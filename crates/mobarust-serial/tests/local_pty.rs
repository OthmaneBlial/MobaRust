#![cfg(unix)]

use std::io::{Read, Write};
use std::time::Duration;

use mobarust_serial::{SerialConnection, SerialError, SerialOptions};
use serialport::{SerialPort, TTYPort};
use tokio::time::timeout;

fn fixture_connection() -> (TTYPort, SerialConnection) {
    let (master, mut slave) = TTYPort::pair().expect("create disposable serial PTY pair");
    let device = slave.name().expect("read disposable PTY name");
    let mut options = SerialOptions::new(device, 115_200);
    options.io_timeout = Duration::from_millis(100);
    options.open_timeout = Duration::from_secs(2);
    slave
        .set_timeout(options.io_timeout)
        .expect("set disposable PTY timeout");
    let connection = SerialConnection::from_open_port(options, Box::new(slave))
        .expect("adopt disposable PTY through serial transport");
    (master, connection)
}

#[tokio::test]
async fn round_trips_through_a_disposable_pseudo_terminal() {
    let (mut master, connection) = fixture_connection();

    master
        .write_all(b"device-to-host")
        .expect("write from disposable device");
    let received = connection
        .read(64)
        .await
        .expect("read from disposable device");
    assert_eq!(received, b"device-to-host");

    let read_task = tokio::task::spawn_blocking(move || {
        let mut reader = master
            .try_clone()
            .expect("clone disposable PTY master for reading");
        let mut received = vec![0_u8; b"host-to-device".len()];
        reader
            .read_exact(&mut received)
            .expect("read device output");
        received
    });
    assert_eq!(
        connection
            .write(b"host-to-device")
            .await
            .expect("write to disposable device"),
        b"host-to-device".len()
    );
    assert_eq!(read_task.await.expect("join PTY reader"), b"host-to-device");
    connection.close().await.expect("close disposable PTY");
}

#[tokio::test]
async fn idle_pseudo_terminal_read_returns_no_data_without_failing() {
    let (_master, connection) = fixture_connection();

    let received = timeout(Duration::from_secs(2), connection.read(64))
        .await
        .expect("idle device read should respect its configured timeout")
        .expect("an idle read is not a session failure");
    assert!(received.is_empty());
    connection.close().await.expect("close disposable PTY");
}

#[tokio::test]
async fn disappearing_pseudo_terminal_is_reported_as_device_loss() {
    let (master, connection) = fixture_connection();
    drop(master);

    let result = timeout(Duration::from_secs(2), connection.read(64))
        .await
        .expect("device loss should not hang");
    assert!(matches!(
        result,
        Err(SerialError::DeviceDisconnected { operation: "read" })
    ));
    connection.cancel().await.expect("cancel lost PTY");
}

#[tokio::test]
async fn output_is_not_lost_when_the_session_turns_to_a_key_meanwhile() {
    let (mut master, connection) = fixture_connection();

    // The session waits for output, then turns to something the user typed.
    let given_up = timeout(Duration::from_millis(20), connection.read(64)).await;
    assert!(given_up.is_err(), "nothing to read yet");
    master
        .write_all(b"printed meanwhile")
        .expect("write from disposable device");
    tokio::time::sleep(Duration::from_millis(30)).await;

    assert_eq!(
        connection.read(64).await.expect("read what was printed"),
        b"printed meanwhile"
    );
    connection.close().await.expect("close disposable PTY");
}

#[tokio::test]
async fn a_long_paste_waits_for_a_slow_device_while_its_output_is_read() {
    let (mut master, connection) = fixture_connection();
    master
        .set_timeout(Duration::from_secs(5))
        .expect("set disposable PTY timeout");
    let paste = vec![b'x'; 48 * 1024];
    let expected = paste.len();
    let device = tokio::task::spawn_blocking(move || {
        // The device is busy for longer than one I/O timeout.
        std::thread::sleep(Duration::from_millis(400));
        master.write_all(b"ready").expect("print while busy");
        let mut taken = 0;
        let mut buffer = [0_u8; 1024];
        while taken < expected {
            taken += master.read(&mut buffer).expect("read the paste");
        }
        (taken, master)
    });

    let mut printed = Vec::new();
    let write = connection.write(&paste);
    tokio::pin!(write);
    let written = loop {
        tokio::select! {
            result = &mut write => break result.expect("a slow device is not a failure"),
            output = connection.read(64) => printed.extend(output.expect("read while writing")),
        }
    };
    assert_eq!(written, expected);
    let (taken, _master) = device.await.expect("join the device");
    assert_eq!(taken, expected);
    if printed.is_empty() {
        printed = connection.read(64).await.expect("read after writing");
    }
    assert_eq!(printed, b"ready");
    connection.close().await.expect("close disposable PTY");
}
