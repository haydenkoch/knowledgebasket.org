# Ops And Content Workflows

## Review and publish

All five submission forms create pending records. Open Inbox and select a submission to read it beside the list. Publish it, reject it, or use Edit first to change it. When something must be corrected before it can be published, the button says Fix listing. Filters narrows the list to one kind. Choosing a type of listing, such as Jobs, shows what people sent in first and then the imports of that type. The list has pages, and Show all opens only that kind.

Imports are decided in the inbox too, after everything people sent in. A new event that is already over is not imported. Each one says why it needs a look and shows what would change on an existing listing. Use Hold for info in the More menu when something has to be asked first. The same review is at Sources, Import review, where several imports can be published or rejected together. Its search finds an import by its title, its source or its web address. Site administrators decide ownership claims on the organization record and answer privacy requests on Privacy requests. Closing a privacy request only shows the reply in the person's account; make the change to the listing first.

## Sources

Sources lists every website and calendar that is checked for new listings, problems first. Needs attention lists only the ones with a problem and says what is wrong and what to do about it. Open a source to see its last checks, use Check now, or switch automatic checks on and off. Put on hold and Retire are in the More menu. A source on hold is not checked until someone uses Remove hold.

## Duplicates and curated lists

Possible duplicates, in the More tools menu on Events, shows likely copies side by side with the differences marked. Keep this one fills its gaps from the other events, then removes them for good. Not duplicates hides a match in that browser only. Events whose titles name different years are not matched.

Curated lists are ordered sets of published events. Adding or removing an event saves at once. A new order is saved with Save order. Visitors see the order of the Featured list when they sort Events by Featured first; calendars that follow a list stay in date order. Removing an event from a list does not delete the event. Each row says when visitors cannot see an event because it is over, unlisted or not published. Delete list, in the list's More menu, removes the list for good and leaves its events in Events; calendars that follow the list become empty.

A new listing starts with the cursor in its title. Save draft needs only a title and keeps it private. Publish puts it on the site at once, when everything under Needed to publish is there. Needed to publish lists what must be there first and Still to add lists what would help. Both jump to the field. Once published, only mistakes are listed, under Needs a look. Publish is the main button. Its arrow holds the other outcomes: move to drafts, send to review, close or cancel, and reject with a reason. The words beside the status say whether the public sees what is on screen: Saved, not public yet, All changes are live, or Changes not live yet. After publishing, View on site opens the public page.

Drop a file on the cover to upload a picture. In Red Pages that place holds the logo, and the cover picture is under More pictures. Text pasted from Word, Google Docs or an email keeps its headings, lists, links, bold and italics and drops other styling. Dates can be typed as they are printed, such as Saturday, Feb 6. An end time without an end date uses the start date. A failed save keeps everything typed.

## Homepage

Drag sections into order in `/admin/settings/homepage`, open one to change what it shows, then Save draft or Publish. Visitors see changes only after Publish. Preview saves the draft and opens it in a new tab. A section that says Not shown is left out of the homepage until it has something in it.

## Search visibility

Quick find in admin finds listings in every state, including drafts, submissions in review and past events, and shows the status of each. Public search does not.

Admins use `/admin/settings/search` to preview public results. PostgreSQL queries exclude unpublished and unlisted content at read time.

## Documentation Rule

Whenever a submission or moderation flow changes, update the corresponding route behavior and this document in the same slice.
