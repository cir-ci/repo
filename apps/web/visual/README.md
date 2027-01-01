# Visual tests of the dashboard's pages

`pages.visual.test.tsx` renders the main pages (builds list, build review, Inbox, Reviews, Triage, Insights, settings) through the app's own router, sidebar included, in light and dark, on a desktop (1280x800) and a phone (390x844), and calls `toMatchScreenshot`. They show what a change of `@circi/ui` does to the real app.

`next.visual.test.tsx` does the same for the next design (its switch on): every area of its shell, with the drawer closed and open, on a desktop (1440x900), a tablet (820x1100) and a phone (390x844). Its answers are `next-data.ts`.

```sh
pnpm test:visual:pages                  # exits 1 when a page looks different from where this branch left origin/main
pnpm test:visual:pages --base <commit>  # the same against another commit
pnpm test:visual:check                  # the pages and the components of packages/ui/visual
```

`scripts/visual-check.mjs` takes the pictures of the base commit in a temporary worktree (once per commit, kept in `.circi/reference`), then this tree's, and compares them pixel by pixel. New pictures are listed but don't fail. No CI job runs it: run it before a change of `@circi/ui` is reviewed.

To send the pages to a CirCI server instead, as the build `web-chromium`, run `pnpm turbo run test:visual --filter=@circi/web` with `CIRCI_API_URL` and `CIRCI_TOKEN` set (see `packages/ui/visual/README.md`, which the setup is shared with).

What keeps them stable: the data is `data.ts` (built on the component tests' fixtures), the clock is the component tests' `fixedClock()`, the browser runs in UTC and en-US with reduced motion, and `fake-files.ts` draws each screenshot from its name. A request `data.ts` has no answer for fails the test.
