# Knowledge Basket public interface

The five coils are Events, Funding, Red Pages, Jobs and Toolbox. Each serves a different decision. Visitors need to know when a gathering happens, whether a grant is open, what a business offers, where a job is based or what a resource contains.

The public site uses its navy header, landscape photography, coil colors and existing typefaces across the home page and collections.

The sans typeface is Josefin Sans, served from `src/lib/assets/fonts` as Knowledge Basket Sans. Adobe's version sits low in its line box, so labels looked off-centre in buttons, inputs and badges. `scripts/build-sans-font.py` rebuilds the open-licensed font with corrected vertical metrics. Center text with flexbox and leave out per-element nudges.

## Finding a listing

The home page offers one search across all five coils and explains each destination. Editors control the content sections below it. Each collection uses a left filter rail on desktop. On phones, the bottom panel keeps search visible and expands to show the filters. People can check the result count and clear their selections without leaving the page.

## Reading a listing

Never underline text, at rest or on hover. Links in running text use `--link` blue at semibold weight and turn navy on hover; navy titles turn `--link` blue on hover. Use `kb-text-link`, `text-link` or `.prose` for this. Email links carry the same colour and weight inline with `text-decoration:none`, because mail apps underline links by default.

Buttons, inputs and selects are 36px high. Filter chips and toggles are 30 to 32px. Use the component defaults and leave out per-page height overrides.

Keep titles, dates, costs and locations legible at narrow widths. Keep controls reachable by keyboard and show when a filter is active. Distinguish an empty result set from an unavailable data source.

The shared layout, browse controls and listing components are the working examples. Check a populated collection and an empty search in the browser when changing them.
