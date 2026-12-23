use super::*;

const SZ: &[u8] = b"**\x18B00000000000000\r\x8a\x11";
const RZ: &[u8] = b"**\x18B0100000023be50\r\n\x11";

fn scan_in_pieces(pieces: &[&[u8]]) -> (Vec<u8>, Option<Direction>) {
    let mut scanner = Scanner::default();
    let mut shown = Vec::new();
    let mut direction = None;
    for piece in pieces {
        let scan = scanner.scan(piece);
        shown.extend_from_slice(&scan.text);
        direction = scan.greeting.map(|(direction, _)| direction).or(direction);
    }
    (shown, direction)
}

#[test]
fn a_greeting_is_found_wherever_the_output_is_cut() {
    for (greeting, expected) in [(SZ, Direction::Receive), (RZ, Direction::Send)] {
        let output = [b"$ sz a\r\nrz\r", greeting].concat();
        for cut in 0..=output.len() {
            let (before, after) = output.split_at(cut);
            let (shown, direction) = scan_in_pieces(&[before, after]);
            assert_eq!(direction, Some(expected), "cut at {cut}");
            // The two stars are only known to be protocol if nothing cuts them off.
            assert!(shown.starts_with(b"$ sz a\r\nrz\r"));
            assert!(!shown.contains(&ZDLE));
            assert!(shown.len() <= 13, "cut at {cut}: {shown:?}");
        }
    }
}

#[test]
fn other_output_passes_the_scanner_unchanged() {
    let wrong_checksum = b"**\x18B0100000023be51\r\n";
    for output in [
        &b"**bold** text and ^X\r\n"[..],
        b"\x18B00000000000000",
        b"*\x18B00000000000000",
        b"**\x18B0800000000022d",
        b"**\x18C00",
        b"***\x18\x18**\x18B0\x1b[m",
        "**\u{18}Bé".as_bytes(),
        wrong_checksum,
    ] {
        for cut in 0..=output.len() {
            let (before, after) = output.split_at(cut);
            let (shown, direction) = scan_in_pieces(&[before, after]);
            assert_eq!(shown, output);
            assert_eq!(direction, None);
        }
    }
}

#[test]
fn what_follows_a_greeting_is_shown() {
    let output = [RZ, b"\r\nrz: timed out\r\n"].concat();
    let mut scanner = Scanner::default();
    let scan = scanner.scan(&output);
    assert_eq!(&*scan.text, b"\r\nrz: timed out\r\n");
    assert!(scan.greeting.is_none(), "it no longer waits for an answer");
}

#[test]
fn a_telnet_server_is_asked_to_escape_control_characters() {
    // The library writes this greeting itself. It is replaced for Telnet.
    assert_eq!(receiver_greeting(ABILITIES), RZ);
    let mut machine = Receiver::with_flow_control(0, true).unwrap();
    assert!(matches!(machine.poll(), Action::WriteWire(frame) if frame == RZ));
    let asking = receiver_greeting(ABILITIES | ESCAPE_CONTROLS);
    assert_eq!(&asking[..14], b"**\x18B0100000063");
    let digits = [&b"\x18B"[..], &asking[4..18]].concat();
    assert_eq!(greeting_direction(&digits), Some(Direction::Send));
}

#[test]
fn the_contents_of_a_file_never_act_as_keys() {
    let every_byte: Vec<u8> = (0..=255).collect();
    let mut output = Vec::new();
    push_without_keys(&mut output, &every_byte.repeat(2));
    push_without_keys(&mut output, b"**\x18B0600000000cd85\r\n\x11");
    let keys: Vec<_> = output
        .iter()
        .filter(|byte| (1..b' ').contains(*byte) && !matches!(**byte, ZDLE | 0x11))
        .collect();
    assert!(keys.is_empty(), "{keys:?}");
    let mut last = Vec::new();
    push_without_keys(&mut last, b"**\x18B0800000000022d\r\n");
    assert!(last.ends_with(b"\r\n"), "rz waits for this line end");
}

#[test]
fn sent_names_stay_in_the_folder() {
    for (sent, expected) in [
        (&b"report.txt"[..], "report.txt"),
        (b"/etc/passwd", "passwd"),
        (b"../../.ssh/authorized_keys", "authorized_keys"),
        (b"C:\\Users\\a.txt", "a.txt"),
        (b".bashrc", "_bashrc"),
        (b"..", "_."),
        (b"dir/", "received file"),
        (b"", "received file"),
        (b"a\x1b]0;b\n.txt", "a_]0;b_.txt"),
        ("a\u{202e}txt.exe".as_bytes(), "a_txt.exe"),
        (b"caf\xe9.txt", "caf\u{fffd}.txt"),
    ] {
        let expected = if cfg!(windows) && expected == "_." {
            "_"
        } else {
            expected
        };
        assert_eq!(safe_name(sent), expected);
    }
    let long = safe_name(format!("{}.tar", "é".repeat(200)).as_bytes());
    assert!(long.len() <= MAX_NAME_BYTES && long.ends_with("é.tar"));
}

#[test]
fn after_a_cancelled_file_the_prompt_is_shown_but_not_its_contents() {
    for (output, expected) in [
        (
            &b"\x18\x18\x08\x08failed\r\n$ "[..],
            &b"\x08\x08failed\r\n$ "[..],
        ),
        (
            b"data\x18i\xd3\x9a\x01\x02line\nlicode 128\r\n\x1b[1m$ ",
            b"\x1b[1m$ ",
        ),
        (b"data\x18i\xd3\x9a\x01\x02\x00\n\x00\xff", b""),
        (b"$ ", b"$ "),
        (b"", b""),
    ] {
        assert_eq!(text_after_protocol(output), expected);
    }
}

/// Connects both ends in memory. The far one sees and says only bytes.
fn wire(
    line: Line,
    input: &[u8],
) -> (
    Wire,
    mpsc::Sender<Vec<u8>>,
    mpsc::Receiver<Order>,
    watch::Sender<bool>,
) {
    let (to_us, incoming) = mpsc::channel(1024);
    let (outgoing, from_us) = mpsc::channel(2);
    let (cancel, cancelled) = watch::channel(false);
    let wire = Wire::new(incoming, outgoing, cancelled, line, input.to_vec());
    (wire, to_us, from_us, cancel)
}

const LINE: Line = Line {
    changes_controls: false,
    chunk: 3000,
    window: 8,
};

/// Plays `sz` and returns everything it was sent.
async fn play_sz(
    files: Vec<(&'static str, Vec<u8>)>,
    to_us: mpsc::Sender<Vec<u8>>,
    mut from_us: mpsc::Receiver<Order>,
    piece: usize,
) -> Vec<u8> {
    let mut machine = Sender::new().unwrap();
    let length = SZ.len();
    machine.wire_written(length);
    let mut files = files.into_iter();
    let mut offer = |machine: &mut Sender| match files.next() {
        Some((name, data)) => {
            let size = u32::try_from(data.len()).unwrap();
            machine
                .start_file(FileInfo::new(name.as_bytes(), Some(Position::new(size))))
                .unwrap();
            Some(data)
        }
        None => {
            machine.finish().unwrap();
            None
        }
    };
    let mut heard = Vec::new();
    let mut input = Vec::new();
    let mut current = offer(&mut machine);
    loop {
        match machine.poll() {
            Action::WriteWire(bytes) => {
                let length = bytes.len();
                for part in bytes.chunks(piece) {
                    to_us.send(part.to_vec()).await.unwrap();
                }
                machine.wire_written(length);
            }
            Action::ReadFile { offset, max_len } => {
                let data = current.as_ref().unwrap();
                let from = offset.get() as usize;
                machine
                    .submit_file(&data[from..data.len().min(from + max_len)])
                    .unwrap();
            }
            Action::Event(Event::FileCompleted) => current = offer(&mut machine),
            Action::Event(Event::SessionCompleted) => {
                to_us.send(b"$ ".to_vec()).await.unwrap();
                return heard;
            }
            Action::Idle if input.is_empty() => {
                let Some(Order::Write(bytes)) = from_us.recv().await else {
                    return heard;
                };
                heard.extend_from_slice(&bytes);
                input = bytes;
            }
            Action::Idle => {
                let used = machine.submit_wire(&input).unwrap();
                input.drain(..used);
            }
            action => panic!("unexpected {action:?}"),
        }
    }
}

#[tokio::test]
async fn received_files_never_replace_others() {
    let folder = tempfile::tempdir().unwrap();
    std::fs::write(folder.path().join("a.tar.gz"), b"mine").unwrap();
    let big: Vec<u8> = (0..100_000_u32).flat_map(u32::to_le_bytes).collect();
    let files = vec![
        ("/srv/a.tar.gz", b"theirs".to_vec()),
        ("big", big.clone()),
        ("empty", Vec::new()),
    ];
    let (mut wire, to_us, from_us, _cancel) = wire(LINE, b"");
    let far_end = tokio::spawn(play_sz(files, to_us, from_us, 700));
    let mut saved = Vec::new();
    receive(&mut wire, folder.path(), |report| {
        if let Report::Done(name) = report {
            saved.push(name);
        }
    })
    .await
    .unwrap();
    let heard = far_end.await.unwrap();
    assert!(heard.starts_with(RZ));
    assert_eq!(
        wire.into_rest(),
        b"$ ",
        "the prompt belongs to the terminal"
    );
    assert_eq!(saved, ["a.tar (1).gz", "big", "empty"]);
    let read = |name: &str| std::fs::read(folder.path().join(name)).unwrap();
    assert_eq!(read("a.tar.gz"), b"mine");
    assert_eq!(read("a.tar (1).gz"), b"theirs");
    assert_eq!(read("big"), big);
    assert_eq!(read("empty"), b"");
    assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 4);
}

#[tokio::test]
async fn a_cancelled_file_leaves_nothing_behind() {
    let folder = tempfile::tempdir().unwrap();
    let (mut wire, to_us, from_us, cancel) = wire(LINE, b"");
    let files = vec![("big", vec![b'x'; 3_000_000])];
    let far_end = tokio::spawn(play_sz(files, to_us, from_us, 700));
    let result = receive(&mut wire, folder.path(), |report| {
        if matches!(report, Report::Bytes(bytes) if bytes > 100_000) {
            cancel.send_replace(true);
        }
    })
    .await;
    assert_eq!(result, Err(Stop::Cancelled));
    assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 0);
    far_end.abort();
}

#[tokio::test]
async fn sent_files_arrive_whole() {
    let folder = tempfile::tempdir().unwrap();
    let every_byte: Vec<u8> = (0..=255).cycle().take(90_001).collect();
    let mut files = Vec::new();
    for (name, data) in [("a b.bin", &every_byte), ("two", &b"rm -rf x\n".to_vec())] {
        let path = folder.path().join(name);
        std::fs::write(&path, data).unwrap();
        files.push(OutgoingFile::check(path).await.unwrap());
    }
    let (mut wire, to_us, mut from_us, _cancel) = wire(LINE, RZ);
    let far_end = tokio::spawn(async move {
        let mut machine = Receiver::with_flow_control(0, true).unwrap();
        machine.wire_written(RZ.len());
        let mut received: Vec<(String, Vec<u8>)> = Vec::new();
        let mut input = Vec::new();
        loop {
            match machine.poll() {
                Action::WriteWire(bytes) => {
                    let length = bytes.len();
                    to_us.send(bytes.to_vec()).await.unwrap();
                    machine.wire_written(length);
                }
                Action::Event(Event::FileStarted(info)) => {
                    received.push((String::from_utf8_lossy(info.name).into(), Vec::new()));
                }
                Action::WriteFile(bytes) => {
                    let length = bytes.len();
                    received.last_mut().unwrap().1.extend_from_slice(bytes);
                    machine.file_written(length).unwrap();
                }
                Action::Event(Event::FileCompleted) => {}
                Action::Event(Event::SessionCompleted) => return received,
                Action::Idle if input.is_empty() => match from_us.recv().await {
                    Some(Order::Write(bytes)) => input = bytes,
                    _ => panic!("the sender gave up"),
                },
                Action::Idle => {
                    let used = machine.submit_wire(&input).unwrap();
                    input.drain(..used);
                }
                action => panic!("unexpected {action:?}"),
            }
        }
    });
    let mut done = 0;
    send(&mut wire, files, |report| {
        done += u32::from(matches!(report, Report::Done(_)));
    })
    .await
    .unwrap();
    assert_eq!(done, 2);
    let received = far_end.await.unwrap();
    assert_eq!(received[0], ("a b.bin".into(), every_byte));
    assert_eq!(received[1], ("two".into(), b"rm -rf x\n".to_vec()));
}

#[tokio::test]
async fn a_server_that_gives_up_stops_the_sender_at_once() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("big");
    std::fs::write(&path, vec![b'x'; 3_000_000]).unwrap();
    let files = vec![OutgoingFile::check(path).await.unwrap()];
    let line = Line {
        window: 100_000,
        ..LINE
    };
    let (mut wire, to_us, mut from_us, _cancel) = wire(line, RZ);
    let far_end = tokio::spawn(async move {
        let mut taken = 0;
        let mut position_sent = false;
        while let Some(Order::Write(bytes)) = from_us.recv().await {
            taken += bytes.len();
            if !position_sent {
                position_sent = true;
                to_us
                    .send(b"**\x18B0900000000a87c\r\n\x11".to_vec())
                    .await
                    .unwrap();
            }
            if taken > 50_000 {
                // `rz` died, and its last words end with a prompt.
                to_us.send(CANCEL.to_vec()).await.unwrap();
                to_us.send(b"rz: disk full\r\n$ ".to_vec()).await.unwrap();
                break;
            }
        }
        (taken, from_us)
    });
    let result = send(&mut wire, files, |_| {}).await;
    let (_, mut from_us) = far_end.await.unwrap();
    assert_eq!(result, Err(Stop::Refused));
    wire.give_up(Direction::Send, &Stop::Refused).await;
    let rest = wire.into_rest();
    let mut late = 0;
    while let Ok(Order::Write(bytes)) = from_us.try_recv() {
        late += bytes.len();
    }
    assert!(late <= 2 * 3100 * 2, "{late} bytes were still sent");
    assert!(rest.ends_with(b"rz: disk full\r\n$ "), "{rest:?}");
}
