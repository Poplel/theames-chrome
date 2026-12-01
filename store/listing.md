# Theames for Teams: store listing (Chrome Web Store + Edge Add-ons)

Package: the extension files zipped, without `store/` and dot-files (locally: `tools/build-chrome-ext.sh --zip`
-> `chrome-extension-1.0.0.zip`). Upload the same zip to both stores.
Images: `chrome-store/images/`.

| Field | Chrome Web Store | Edge Add-ons |
|---|---|---|
| Category | Productivity → Tools (or "Fun") | Productivity |
| Language | English | English |
| Icon | in the zip (128) | `images/logo-300.png` (300x300) |
| Screenshots (1280x800) | `screenshot-1-themes`, `-2-marketplace`, `-3-settings` | same |
| Small promo tile (440x280) | `promo-small-440x280.png` | same (optional) |
| Homepage / website | https://theames.poplel.xyz/ | same |
| Support | https://theames.poplel.xyz/ (or me@poplel.xyz) | same |
| Privacy policy URL | https://theames.poplel.xyz/privacy | same |

Add 1–2 screenshots of a themed **real** Teams tab if you can (blank out chat names and messages first).

---

## Name
Theames for Teams

## Summary (132 characters max)
Themes and mods for Microsoft Teams on the web, using the same .theame files as the Theames app.

## Description

Theames themes Microsoft Teams on the web (teams.microsoft.com, teams.cloud.microsoft and teams.live.com).
It uses the same .theame files as the Theames desktop app.

• Backgrounds: an image, colour or gradient behind Teams
• Chat styles: a new look for the chat and message area
• Mods: small add-ons that change how Teams looks and works, such as a bottom dock, games to play with your teammates, a meme picker and a terminal look
• Tab icon: swap the Teams tab's favicon
• Theme settings: colours, sliders and switches, adjusted live

Mix and match: take the background from one theme and the chat style and mods from another.

Get themes from the built-in marketplace, or import .theame files you made or downloaded. Every marketplace file is
checked against a SHA-256 hash published on a separate server before it's installed or offered as an update. Updates
are offered, never forced. Teams pages can only read the theme you picked: they can't change your settings, install
anything or trust a theme.

Mods need Chrome's per-extension "Allow user scripts" switch (or Edge's). Theames shows you where to turn it on.
Backgrounds, chat styles and icons work without it.

Theames has no account and no analytics, and it never reads your messages.

Make your own themes: https://theames.poplel.xyz/docs

Theames is an independent project and isn't made by or affiliated with Microsoft. Microsoft Teams is a trademark of
Microsoft Corporation.

---

## Privacy tab (Chrome Web Store)

### Single purpose
Applies themes the user chooses (backgrounds, chat styles, tab icons and mods) to Microsoft Teams on the web.

### Permission justifications

**userScripts**
Mods are scripts the user picks and installs themselves, either by importing a .theame file or by choosing one from the
marketplace, and then turns on one by one in the popup. The extension runs exactly the mods the user selected, only in
their Teams tabs, with chrome.userScripts.execute. It never runs code the user didn't choose, and it never fetches code
when a page loads: mods run from the theme files saved in the extension. Mods stay off until the user turns on "Allow
user scripts", and the popup explains why that's needed.

**storage**
Saves the user's settings: which theme parts are selected, theme setting values, update preferences and the hash of
each theme version the user trusted.

**unlimitedStorage**
Installed .theame files (zip archives with background images) are kept in the extension's IndexedDB. A few themes can
go past the default quota.

**alarms**
Runs the optional "Check for updates automatically" check every 6 hours. The user can turn it off.

**Host permission: teams.microsoft.com, teams.cloud.microsoft, teams.live.com**
These are the only sites the extension themes. Its content scripts add the selected background, chat style and tab icon
there, and mods run only there.

**Host permission: media.pophosting.xyz**
The Theames marketplace, where the theme files are listed and downloaded from, only when the user browses the
marketplace or an update check runs.

**Host permission: hashes.pophosting.xyz**
A separate server that publishes the SHA-256 hash of every marketplace file. A file is only installed or offered as an
update if it matches.

### Remote code
**Yes**, only through the User Scripts API. Mods are JavaScript inside .theame files that the user chose to install
and then selected in the popup, the same model as a user-script manager. No other code is fetched or evaluated, the
extension's own code is all in the package, and its pages have the default MV3 CSP.

### Data usage
Collected: **none**. The extension doesn't collect or send any user data. Settings and themes stay in the browser. The
marketplace and hashes servers only receive plain file requests (no cookies, `credentials: "omit"`).

Certify: doesn't sell data · doesn't use or transfer it for unrelated purposes · doesn't use it for creditworthiness.

---

## Edge Add-ons extras

- **Notes for certification:** Install a theme from the popup (Add → Browse the marketplace → Aurora → Install), select
  its background, then open https://teams.microsoft.com (any Microsoft account; teams.live.com works with a personal
  account). To check mods, turn on "Allow user scripts" in edge://extensions → Theames for Teams → Details, then select
  the Bottom Dock mod. No test account is needed for the popup.
- Search terms: Teams, themes, dark mode, background, customize, mods

## Chrome Web Store reviewer notes (Test instructions)
Same as the Edge notes above. No login is needed to review the popup and marketplace. Theming needs a Teams sign-in,
and a free personal Microsoft account at https://teams.live.com is enough.

---

## Work machines (IT)

- Chrome and Edge have **no policy that turns "Allow user scripts" on** for an extension. Each user switches it on
  themselves, and admins can only block it (`ExtensionSettings` → `blocked_permissions: ["userScripts"]`). Google has
  said changes for force-installed extensions are coming. Without it, backgrounds, chat styles and icons still work.
- Admins who allowlist extensions need the store ID(s) once they're published: `ExtensionInstallAllowlist`.
