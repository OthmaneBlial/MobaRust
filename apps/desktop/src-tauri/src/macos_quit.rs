use objc2::runtime::{AnyObject, ClassBuilder, Sel};
use objc2::{MainThreadMarker, sel};
use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
use std::io;
use std::sync::OnceLock;

static ALLOW_QUIT: OnceLock<Box<dyn Fn() -> bool + Send + Sync>> = OnceLock::new();

pub(crate) fn install(allow_quit: impl Fn() -> bool + Send + Sync + 'static) -> io::Result<()> {
    let main_thread =
        MainThreadMarker::new().ok_or_else(|| io::Error::other("not on main thread"))?;
    let application = NSApplication::sharedApplication(main_thread);
    let delegate = application
        .delegate()
        .ok_or_else(|| io::Error::other("application delegate missing"))?;
    let object: &AnyObject = delegate.as_ref();
    let superclass = object.class();
    let selector = sel!(applicationShouldTerminate:);
    if superclass.instance_method(selector).is_some() {
        return Ok(());
    }
    let mut subclass = ClassBuilder::new(c"MobaRustQuitDelegate", superclass)
        .ok_or_else(|| io::Error::other("quit delegate class already registered"))?;
    // SAFETY: The method has the signature required by NSApplicationDelegate.
    unsafe {
        subclass.add_method(
            selector,
            should_terminate
                as extern "C-unwind" fn(
                    *mut AnyObject,
                    Sel,
                    *mut NSApplication,
                ) -> NSApplicationTerminateReply,
        );
    }
    ALLOW_QUIT
        .set(Box::new(allow_quit))
        .map_err(|_| io::Error::other("quit delegate already installed"))?;
    let class = subclass.register();
    application.setDelegate(None);
    // SAFETY: On the main thread, extend Tao's delegate without changing its layout or existing methods.
    unsafe { AnyObject::set_class(object, class) };
    application.setDelegate(Some(&delegate));
    Ok(())
}

extern "C-unwind" fn should_terminate(
    _: *mut AnyObject,
    _: Sel,
    _: *mut NSApplication,
) -> NSApplicationTerminateReply {
    if ALLOW_QUIT.get().is_none_or(|allow_quit| allow_quit()) {
        NSApplicationTerminateReply::TerminateNow
    } else {
        NSApplicationTerminateReply::TerminateCancel
    }
}
