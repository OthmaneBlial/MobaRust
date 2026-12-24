# ADR 0061: Web pages of devices in isolated tabs

Status: accepted, 24 December 2026

## Context

Switches, firewalls, server controllers and hypervisors are run from a web page. Their pages
often have a certificate nobody signed, old scripts and a login that opens everything. Such a
page must not reach the terminals, files and secrets of MobaRust, and a click must not lead
the user to another server without a word.

An `iframe` in the interface shares the process and the certificate rules of the interface, and
many devices forbid it. A second Tauri window or view gets the bridge that carries commands.

## Decision

- A page is a view of the system (WebKit, WebView2, WebKitGTK) that MobaRust makes itself,
  without Tauri. It has no bridge, so there is no command it could call.
- Its cookies and storage live in memory, or in a folder that is removed with the tab on
  Windows. Camera, microphone, location, clipboard and developer tools are off.
- The one word the page can send is that `F6` was pressed in it, to give the keys back.
- A page stays on its own host. Every other host, a way back from HTTPS to HTTP and a new
  window elsewhere wait for the user, with the address in full. Only `http` and `https` open.
- A certificate that the computer does not trust stops the page before anything is sent. The
  user can compare its SHA-256 fingerprint and trust exactly this one. It is saved with the
  session. Another certificate later stops the page, and only the session editor can forget the
  old one.
- Files go to Downloads under a safe and free name. Nothing is opened.
- **Open it through** a saved SSH session starts a SOCKS proxy on a free port of this computer
  for this page. It signs in like the session and ends with the tab.
- The page lies over the interface. It is hidden while a menu or dialog needs its place.

## Consequences

- Passwords of a page are typed in the page. MobaRust does not fill or save them.
- While the tab is open, other programs of this computer can use the port of its proxy, as
  with every dynamic forward.
- The path through SSH needs macOS 14, where WebKit got a proxy for one page. It is looked up
  at run time, so MobaRust still starts on older versions and says what is missing.
- WebKitGTK keeps an agreed certificate for the whole run. Each page therefore checks the
  certificate again once it is known, and stops when it was not agreed for this page.
- Pictures and scripts that a page loads from other hosts still load, as in a browser.
