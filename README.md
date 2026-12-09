# HidePole

HidePole is a Chrome Manifest V3 extension by ROI Magnet for visually covering sensitive details on webpages during screen sharing and recording. Pick an element, draw a box, or hide a phrase while keeping the rest of the page visible.

## Install from source

The current distribution is an unpacked extension. The `extension/` directory contains everything Chrome needs.

1. Clone or download this source.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select `extension/`, the folder containing `manifest.json`.
4. Pin HidePole from Chrome’s Extensions menu.

## Hide a detail

Open a supported webpage, click HidePole in the toolbar, and turn it on for the site. Use **Pick** for an element, **Box** for a region, or **Hide text** for a word or phrase. Use **Show page tools** for the optional dock. The right-click menu also offers current-tab masking.

Choose where new masks apply in **Save new masks**.

- **Just this tab** keeps the rules in Chrome session storage for the current tab and origin. They can survive reload and end when the tab or browser closes.
- **Remember this page** saves a rule for the current path and hash route.
- **Remember this site** saves a rule for the same origin.

Use **Manage masks** to pause, remove or edit rules, and **Saved setups** to reuse groups of saved page and site rules. **Cover tab** adds an opaque page cover until you uncover it, reload, or navigate away.

## Before sharing

Use **Redacted** for sensitive details. Blur and Frosted can leave content readable. Share the browser tab and check the audience’s view after scrolling or changing the page layout.

HidePole applies visual masks. The original page content can still be available through the DOM, clipboard or accessibility tools. Chrome’s address bar and other browser UI sit outside the page, and Chrome restricts extensions on its own pages and the Web Store. Pick and Hide text operate in the top-level page. For an embedded frame or canvas, try covering the visible area with Box and verify the result.

## Privacy and permissions

- Website access lets the extension inspect the page and apply saved masks on supported sites.
- `storage` keeps saved rules, setups and preferences in the local Chrome profile, and tab rules in session storage. An on-site storage marker can tell HidePole to prepare existing masks during load.
- `activeTab` supports interaction with the tab you are using.
- `contextMenus` adds shortcuts for hiding selected text, masking an element and covering a tab.

The extension processes page content locally and makes no network requests. If you export saved masks, the resulting JSON can contain site addresses, phrases and other rule details.

## Develop and verify

The extension uses plain HTML, CSS and JavaScript. Reload it at `chrome://extensions` after editing the source, then reload the test page. Test with fictional data on a supported webpage and verify that Pick, Box, Hide text, scope changes and Undo behave as expected. Record the receiving end of a test screen share before relying on masking in a live presentation.

## License

HidePole’s extension source code is available under the [MIT License](LICENSE). Plus Jakarta Sans keeps its [SIL Open Font License](extension/fonts/OFL.txt).
