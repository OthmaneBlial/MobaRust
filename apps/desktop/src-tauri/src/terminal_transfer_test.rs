use super::*;

const SZ: &[u8] = b"rz\r**\x18B00000000000000\r\x8a\x11";
const LINE: Line = Line {
    changes_controls: false,
    chunk: 1024,
    window: 4,
};

fn link() -> (Arc<Link>, mpsc::Receiver<Order>, Arc<Mutex<Vec<Stage>>>) {
    let stages = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&stages);
    let (link, orders) = Link::new(LINE, move |transfer| {
        if let Some(transfer) = transfer {
            seen.lock().unwrap().push(transfer.stage);
        }
    });
    (link, orders, stages)
}

fn stage(link: &Link) -> Option<Stage> {
    link.lock().shown.as_ref().map(|transfer| transfer.stage)
}

#[test]
fn a_transfer_only_starts_after_an_answer() {
    let (link, mut orders, stages) = link();
    assert_eq!(&*link.incoming(SZ), b"rz\r\r\n");
    assert_eq!(
        &*link.incoming(&SZ[3..]),
        b"",
        "a repeated greeting is hidden"
    );
    assert_eq!(stage(&link), Some(Stage::Asked));
    assert_eq!(stages.lock().unwrap().len(), 1, "it asks only once");
    assert!(orders.try_recv().is_err(), "nothing is sent unasked");
    assert_eq!(link.admits("x"), Ok(true), "typing goes on");

    // Ctrl+C refuses, and the next one reaches the server as usual.
    assert_eq!(link.admits("\x03"), Ok(false));
    assert!(matches!(orders.try_recv(), Ok(Order::Write(bytes)) if bytes == CANCEL));
    assert_eq!(stage(&link), None);
    assert_eq!(link.admits("\x03"), Ok(true));
}

#[test]
fn the_question_goes_away_when_the_server_goes_on() {
    let (link, _orders, _) = link();
    link.incoming(SZ);
    assert_eq!(
        &*link.incoming(b"sz: timed out\r\n$ "),
        b"sz: timed out\r\n$ "
    );
    assert_eq!(stage(&link), None);
    let folder = std::env::temp_dir();
    assert!(
        link.start(Work::Receive(folder), Arc::default()).is_err(),
        "a late answer starts nothing"
    );
}

#[tokio::test]
async fn output_returns_to_the_terminal_in_order() {
    let folder = tempfile::tempdir().unwrap();
    let (link, mut orders, stages) = link();
    link.incoming(SZ);
    link.start(Work::Receive(folder.path().into()), Arc::default())
        .unwrap();
    assert!(link.admits("ls\r").is_err(), "the line is busy");
    assert!(matches!(orders.recv().await, Some(Order::Write(_))));
    assert_eq!(&*link.incoming(b""), b"", "a quiet line is no answer");
    // The server has no file after all: it ends and its shell goes on.
    assert_eq!(&*link.incoming(b"**\x18B0800000000022d\r\x8a"), b"");
    assert!(matches!(orders.recv().await, Some(Order::Write(_))));
    link.incoming(b"OO$ sz b\r\n");
    assert!(matches!(orders.recv().await, Some(Order::Release)));
    assert_eq!(link.admits("ls\r"), Ok(true));
    // It was still under way when the transfer ended, with the next greeting.
    link.incoming(SZ);
    assert_eq!(link.release(), b"$ sz b\r\nrz\r\r\n");
    assert_eq!(stage(&link), Some(Stage::Asked));
    assert!(stages.lock().unwrap().contains(&Stage::Completed));
}

#[tokio::test]
async fn a_new_shell_gets_nothing_of_an_old_transfer() {
    let folder = tempfile::tempdir().unwrap();
    let (link, mut old, _) = link();
    link.incoming(SZ);
    let running = Arc::new(RwLock::default());
    link.start(Work::Receive(folder.path().into()), Arc::clone(&running))
        .unwrap();
    let mut new = link.interrupt();
    assert_eq!(stage(&link), Some(Stage::Failed));
    drop(running.write().await);
    while old.recv().await.is_some() {}
    assert!(new.try_recv().is_err());
    assert_eq!(&*link.incoming(b"$ "), b"$ ");
}
