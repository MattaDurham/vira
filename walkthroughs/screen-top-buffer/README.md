# Space below the screen edge

Vira now adds 24 CSS pixels below the device's top safe area before the
header controls. The same buffer applies to full-screen panel headers,
the navigation drawer and the launcher. It stays inside the sticky or
fixed header when the page scrolls.

The buffer applies to the mobile layout and devices with a coarse pointer,
including wide touch tablets. A regular desktop retains its existing spacing.

![Phone layout with a blank top safe area and an additional buffer above the Vira brand, followed by Work and synthetic idea cards.](phone.png)

## Verification

Rendered the branch's actual HTML and stylesheet in Chromium and WebKit at
402 x 874, 874 x 402, 820 x 1180, 1366 x 1024 and 1440 x 900 CSS pixels.
Both a 59-pixel and zero top safe area were checked at the phone size;
tablets used 24 pixels. All 12 browser/configuration checks passed:

- Header and overlay padding includes the safe area plus the buffer.
- The phone/tablet column stays within the viewport width.
- The header and its buffer remain pinned after scrolling 400 pixels.
- Desktop without touch keeps the original 10-pixel header padding.

This is an isolated rendering with app scripts disabled and synthetic idea
rows. No running Vira instance or personal data was used. Safe-area environment
values were substituted for measurement because automated browsers have no
physical notch. The image shows the 402-pixel phone case in WebKit; it does
not simulate the iOS status bar or system blur. The exact blur clearance
remains a physical iPhone/iPad review point.

No server restart or private-state migration is needed.
