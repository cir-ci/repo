# @circi/ui

## 0.0.3

### Patch Changes

- [#70](https://github.com/cir-ci/repo/pull/70) [`4ab2a52`](https://github.com/cir-ci/repo/commit/4ab2a52bfe72341e84bbe26094a4d2599c09bce2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - `PaneDrawer` takes a `footer`: actions or a field that stay at the drawer's bottom while its content scrolls.

- [#70](https://github.com/cir-ci/repo/pull/70) [`4ab2a52`](https://github.com/cir-ci/repo/commit/4ab2a52bfe72341e84bbe26094a4d2599c09bce2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - `PaneDrawer` takes `tabs`: a switch between what the drawer can show, drawn in place of its heading.

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The next design's colors, type, sizes, motion and fonts, behind a switch that is off, so the dashboard looks the same.

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A selected tab is scrolled into view in a row wider than its box, and removing one `CirciTheme` no longer changes the design for the others. In the next design, behind its switch, Added, Removed, Flaky and Unchanged are in their state's color and an error toast has the octagon.

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Buttons, badges, fields, menus, tabs, tooltips, dialogs and toasts restyled for the next design, behind its switch, with visual, contrast, focus, reduced motion and forced colors tests.

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The next design, behind its switch: its own status shapes, select arrow, toast position and shadows, tabs that scroll inside a narrow box, square corners in more components, and less movement when its font arrives.

- [#70](https://github.com/cir-ci/repo/pull/70) [`4ab2a52`](https://github.com/cir-ci/repo/commit/4ab2a52bfe72341e84bbe26094a4d2599c09bce2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - New `ScreenshotPair`, drawn by the coming design: a screenshot before and after, with a line between them marked where the two differ. A long screenshot is cut to the part that changed, and says which part that is. Its page header keeps its title and buttons on one line on a phone. `ConfirmDialog` takes `confirmVariant`, for a question about something that deletes nothing.

- [#70](https://github.com/cir-ci/repo/pull/70) [`4ab2a52`](https://github.com/cir-ci/repo/commit/4ab2a52bfe72341e84bbe26094a4d2599c09bce2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Settings sections, rows, fields, switches and checkboxes restyled for the next design, behind its switch: one box per section, what a field is for on the left and the field at the right edge, stacked on a narrow pane. A select in a row is as wide as its choice. A double click on a confirmation's button confirms once. Loading bars are plain blocks that show without motion too.

- [#68](https://github.com/cir-ci/repo/pull/68) [`2eee49e`](https://github.com/cir-ci/repo/commit/2eee49e591f11882925955e6c1b29eb7f2402690) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Parts for the next design's shell: a pane with slots for a header, view tabs and a right-hand drawer (`PaneFrame`, `PaneTabs`, `PaneDrawer`) and the small drawing of where a screenshot changed (`Footprint`). A menu can open beside its button (`side`), and a resize handle can say at what size it closes (`collapseAt`). Breadcrumbs, navigation rows and segmented controls are restyled behind the switch.

- [#72](https://github.com/cir-ci/repo/pull/72) [`41949bd`](https://github.com/cir-ci/repo/commit/41949bd5afdf0add871c0839187a1174c8085e74) Thanks [@michaelhazan](https://github.com/michaelhazan)! - New design: on a build, only the newest decision shows a message, and on a wide window it covers nothing of the page. For half a minute, an earlier decision can be taken back on its screenshot, with Undo beside "Approved" or "Rejected". After Approve all, that also works for the rest once you decided one of them again, and an Undo that failed because the connection did can be tried again. Messages about something that failed or was left out stay.

- [#70](https://github.com/cir-ci/repo/pull/70) [`4ab2a52`](https://github.com/cir-ci/repo/commit/4ab2a52bfe72341e84bbe26094a4d2599c09bce2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - `ConfirmDialog` takes `confirmVariant="primary"` for a question about something that can be undone. New icons for comparing screenshots (`SideBySideIcon`, `DiffModeIcon`, `SliderModeIcon`, `FlipIcon`), `DetailsIcon`, `ListIcon` and `OfflineIcon`. In the next design a page with its decision at the bottom (`data-toasts="top"`) gets its messages at the top. Placeholders of loading content are visible in the next design when motion is reduced.

- [#72](https://github.com/cir-ci/repo/pull/72) [`41949bd`](https://github.com/cir-ci/repo/commit/41949bd5afdf0add871c0839187a1174c8085e74) Thanks [@michaelhazan](https://github.com/michaelhazan)! - New design: the last lists and boxes with rounded corners are square, the search field on a phone lines up with the list below it, project names in settings fit on a phone, and the CI tabs begin where the code below them begins.

- [#70](https://github.com/cir-ci/repo/pull/70) [`4ab2a52`](https://github.com/cir-ci/repo/commit/4ab2a52bfe72341e84bbe26094a4d2599c09bce2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - `SegmentedLinks`: the segmented control made of links, for a page and the pages beside it in the next design.

- [#67](https://github.com/cir-ci/repo/pull/67) [`abbb628`](https://github.com/cir-ci/repo/commit/abbb6281f7a7c1f3b881e52529396feffa916e15) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Every upload command the dashboard shows is now `npx @circi/cli`, the CLI's own package name. The old `npx circi` only worked with the CLI already installed; without it, npx looks for a different package called `circi`.

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Visual tests of the dashboard's main pages (`pnpm test:visual:pages`), in light and dark, on a desktop and a phone.

## 0.0.2

### Patch Changes

- [#56](https://github.com/cir-ci/repo/pull/56) [`4b98e62`](https://github.com/cir-ci/repo/commit/4b98e625b797f217a27f583b2c03348b8413c2df) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The end-to-end checks that broke when each package got its own Vitest config work again. The Compose smoke test runs @circi/storage's live tests from that package's folder. The visual run (`pnpm test:visual`) receives the `CIRCI_*` settings through Turborepo again, and its uploader looks for the captures at the repository root, where the visual project writes them, so the design system's screenshots upload again.

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Several quick changes in a row each keep their Undo: the oldest messages are no longer hidden after three. Without a connection a change says at once that it couldn't be saved, and closing the tab while changes are still being saved asks first. Signing out forgets changes still under way, so they never show up for the next person. Decisions in one project are sent in the order you made them, from any page. A settings form keeps showing what you saved even if the page can't be refreshed afterward.

## 0.0.1

### Patch Changes

- [#38](https://github.com/cir-ci/repo/pull/38) [`6efde8b`](https://github.com/cir-ci/repo/commit/6efde8bb1b3a199fe9d4894439cf36dab21a51e6) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A ListRow test no longer fails now and then on a busy machine: it no longer depends on where an earlier test left the mouse pointer. Nothing changes in the component.

- [#36](https://github.com/cir-ci/repo/pull/36) [`98437cc`](https://github.com/cir-ci/repo/commit/98437cc08305e1280797643150b09892b4330575) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The dashboard's and the design system's component tests are faster and steadier, with no change to what the app does or looks like: the test browser prefers reduced motion (so no test waits out a transition), one typed fake API and one auth-client mock serve every dashboard test, a test fails on an unexpected `console.error` or unhandled rejection, and a run lists the tests that passed only on their retry. The persisted query cache's write throttle is now an option of `startPersisting` and `restorePersisted` (2 seconds, as before, unless asked).

- [#31](https://github.com/cir-ci/repo/pull/31) [`42f0b8e`](https://github.com/cir-ci/repo/commit/42f0b8e69e1dc06579006d8468aeb9c8a8453a1d) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The resize handle's hover test waits for the highlight's fade-in instead of reading the color at once; it failed now and then on slower machines.
