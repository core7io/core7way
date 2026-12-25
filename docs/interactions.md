# Three working interface patterns

These examples use the fictional workshop library and the built-in dashboard.
Use the [disposable demo](../README.md#try-it-locally) and
[the browser check](../test/owner-ui.mjs) to try them. The code and example
renders belong to this project under [Apache-2.0](../LICENSE).
Keep private project renders and owner preferences outside this repository.

## Find an item

[The filter](../public/picker.js) uses a search input and native buttons.
Type a title, use the down arrow to enter the results and press Enter to
select. The up arrow returns to the input from the first item. Escape clears
the filter. Try a search with no match and return to the previous selection.
The editor keeps the draft accessible while the list is filtered. The library
prompts for another attempt if opening fails.

This pattern is useful when choosing an object to inspect. A short fixed set
of choices needs only a native select. Use a proper combobox if an editable
field must accept a typed value.

## Compare without losing your place

[The editor](../public/editor.js) keeps one draft while you switch between
items, profiles and preview. Choose a workshop item, change its summary,
filter the list and try **Preview changes**. Select a project, run a task and
return to the editor. The selected item and edits should survive, even when
the two columns stack.

![The same workshop with fewer automatic words and the lending guide available on demand](images/preview.png)

On a phone, showing only the current version at the top would put the
difference a screen away. The line above the two versions summarizes the
effect before the detailed comparison. **See impact** goes to the affected
profiles. Try the same flow with touch and at 200% zoom.

![Narrow view showing current and draft word counts together](images/mobile.png)

## Recover from concurrent edits

[The comparison logic](../public/draft.js) keeps the original version, the
owner's draft and the newly published version apart. Open two tabs on the
same revision. In one tab edit the lending guide. In the other change its
body and an unrelated summary, then publish. Try to publish the first draft.

![A choice of conflicting body text with the option to keep the original draft](images/conflict.png)

Choose which conflicting text to keep. Inspect the combined draft and verify
the unrelated summary is still there. Cancel before publishing or confirm
once. Restoring the entire original revision here would undo someone else's
work. Use individual restore for a single correction. Reserve this flow for
consequential submissions where a stale draft can lose content.
