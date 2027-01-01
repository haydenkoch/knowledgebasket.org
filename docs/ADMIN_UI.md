# Admin interface

The admin is used every day by staff who are not technical. Every screen should answer "what needs me, and what do I press" at a glance. Reuse the parts below. Change a shared part rather than making a second version of it.

## Page parts

- List page: `ListToolbar` (title, count, search, Filters, More, one primary button), rows, `Pager`.
- Row: `AdminRow`. Thumbnail, title, one quiet line of details, then status or time on the right. The whole row opens the record. Rows in one list have the same height. No Edit button or pencil next to a row that is already a link.
- Listing table: `AdminReviewQueue`. One line per cell. Long text truncates with a `title`.
- Record page: `AdminPageHeader` with the name, one status line and at most two buttons. The homepage and the listing editor may have three. Other actions go in the More menu.
- Organization or venue page: `DirectoryRecord`. Their lists: `DirectoryList`.
- Things waiting for a decision: `ReviewSplit`, the list on the left and the chosen item on the right. The item is shown by `ReviewPreview`, or by `ImportReview` for an import.
- More menu: a borderless 32px button with three dots, last before the main button. Its items have no icons. An item only for small windows is left out with `IsMobile`, not hidden with CSS: a hidden item still stops the arrow keys. In the listing editor it also holds every change of status, above Delete.
- Unsaved work: `unsavedChanges` tells the page header whether the record is saved, and asks before typed work is lost. Every record page uses it or the listing editor's own version.
- Adding a simple record: `AddDialog` is the button, the dialog, the question before typed work is lost and the confirmation.
- Keyboard: when an action removes or disables what was pressed, call `keepFocus` with the next sensible place.
- Listing editor: `AdminEditorShell`. Writing on the left, options on the right in `AdminEditorSection`. The picture is `EditorCover`. Optional writing is `EditorExtra`, which stays folded until used.
- Status or health: `StatusBadge` or `HealthBadge`, a colored dot with a word. Show it once per record. No pills.
- Hidden detail: `Disclosure`. No bare `<details>` triangle. The Settings group in the sidebar is the one exception.
- Image: `ImageField` shows the picture. No bare file input.
- Fields: `TextField`, `DateField` for a date to type or pick, `ChoiceRow` for two to five choices, `OptionField` for a longer list, `SwitchField` for on or off and `CheckField` for a box to tick in a form. `Checkbox` is only for choosing rows in a table. No native selects. A stored value missing from its list stays chosen, so saving never clears it.
- Images in lists: `ListingImage`, which refuses unreviewed outside addresses. Keep that rule. With no picture it shows the section's icon from `kinds.ts`, the same one as the sidebar. Organizations and venues show their first letter in their own lists.

## Layout

- White page, hairline rules, one accent. Use a bordered panel only when it groups a form. Never put a panel inside a panel.
- Header buttons and toggles are 32px. Form fields and form buttons are 36px. A phone target is at least 32px, with 8px between neighbors.
- The top of a page is one line of controls. No introduction, no counts of things nobody acts on, no permanent notices about a service. Show a notice next to the button it disables.
- One primary button per screen. Destructive actions are quiet until the confirm dialog, where the button for anything that cannot be undone (delete, merge, discard) is red. A confirm dialog stays open with its button dimmed until the answer arrives, then closes at once, so its words never change on the way out.
- Phone pages use a 12px side margin. Rows show title, one detail line and status, and nothing else.

## Words

- Sentence case. Plain words for staff, not database or code words. Never show a slug, ID, enum value, JSON, HTML tag or raw error in the normal view. Technical detail goes in a `Disclosure` named "Technical details".
- Labels for stored values come from `src/lib/admin/labels.ts` and `src/lib/utils/display.ts`.
- Dates: `shortDate` in rows, `formatDateTime` in detail, `timeAgo` for activity.
- An empty list says what will appear there and offers the next step. An error says what happened and what to do.
- "Add" makes something new, never "Create" or "New". The message afterwards says "added". "Reject" turns something down, never "Deny"; only a privacy request is declined. "View on site" opens the public page.
- A menu item or button that asks something first ends in "…".
- A question names the thing: Delete “Summer gatherings”? Its way out is "Cancel", except where that could be read as the action itself, such as cancelling an event.
- A rejection says whether the person who sent it is told. The reason field says "Reason (optional)".
- A list with no matches says "No venues found. Show all venues", centered. "Clear all" appears with two or more filters, or a filter and a search. A search stays in its box and gets no chip. A dot on Filters means a filter is on, not a search.
- No underlines, middle dots, dashes as separators or decorative icons.

## Behavior

- A choice in a menu or filter applies at once. No Apply button. Statuses and kinds are `FilterChoice` rows, with their counts where the page has them; the other filters are fields under a line.
- A list's More menu holds links only: pass them to `ListToolbar` as `tools`.
- When a button cannot be used, the reason sits beside it.
- Saving keeps the reader's place, says what was saved and never loses typed text. A failed save stays on screen under the title until the next edit (`SaveProblem` in the `problem` part of `AdminPageHeader`), not in a passing message. Going back to a list puts the keyboard on the row that was open.
- Everything works by keyboard, at 390px and at 200% zoom.
- A problem with one field takes the reader to it: add `#<field>` to an editor link (`fieldIn` finds the field from the message). The message goes away once they type.
- An import cannot be edited. If something is missing, state it as a fact ("No start date"), and offer "Add by hand" in place of Publish.
- Messages sit at the bottom center, above any buttons there. The admin layout sets this, so don't pass a position.
- After a save the keyboard goes back to where it was. The admin layout does this for forms that call `update()`.
- Example text goes in a hint below the field, not in the box, where it looks filled in. Whatever a hint says about the public site must be true there: check the public page before you write it.
- Save is grey while there is nothing to save. A new item can always be saved. Use `aria-disabled` and a guard in the submit handler, so the keyboard stays on the button.
- Never fill in a fact staff did not give, such as a start time. Leave the box empty and ask for it.
- Lists and pickers match every typed word, in any order, without accents or apostrophes: `matchesWords` on the server, `hasWords` in the browser.
- When two choices share a name, both show their city (`directoryOptions`), and neither is picked automatically.
- A new name or street address on a directory record reaches the linked listings that show exactly the old one; the toast says how many.
- A picker recognises what is stored by its value, its label or its public name (`displayKey`), so older records show as chosen and never twice.
- Browsers keep no `/admin` page (`no-store` in `hooks.server.ts`), so Back never shows a page from before signing in or out.
- A job or funding listing past its deadline, or 60 days old without one, shows as Closed everywhere in the admin, as it does to visitors, even before the sweep stores it (`jobStatusNow`, `fundingStatusNow`).
- Merging keeps every detail the kept record lacks. Details that only make sense together come from one record. A merge never takes a listing out of the public lists, and people whose waiting submission is merged into a live event are told.
- A setting shows and changes the value that is really used, even when it is stored in more than one place.
- A control that changes nothing for visitors or staff does not belong on a page.
