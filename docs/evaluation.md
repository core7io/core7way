# Compare guidance offline

`scripts/evaluate.mjs` helps the library owner check whether a guidance change
improves real work. It prepares the same case for three arms, so you can run
each in a fresh agent session and score the results.

| Arm            | Guidance the participant receives     |
| -------------- | ------------------------------------- |
| `project-only` | None from Core7 Way                   |
| `baseline`     | The baseline snapshot                 |
| `candidate`    | The candidate snapshot or one removal |

The script only reads and writes local files. It doesn't run agents, contact
your Worker or change the library. Use Node 24.22+ or 26 after `npm ci`.

## Try the example

This compares the example library with and without its equipment lending item.

```sh
work=$(mktemp -d)
node scripts/evaluate.mjs wrap examples/library.json 1 "$work/baseline.json"
node scripts/evaluate.mjs prepare --cases examples/evaluation.json \
  --baseline "$work/baseline.json" --omit equipment-loans --out "$work/run"
ls "$work/run/packets"
node scripts/evaluate.mjs summary "$work/run"
```

The summary reports 0 of 6 cases matched, because nothing has been scored.
Delete the temporary folder when you finish.

## Prepare your own run

1. In the owner dashboard, open each revision and choose **Export JSON**. Keep
   the exports in a private folder outside Git, such as `~/way-evaluation`. Add the revision number from the filename to each.

   ```sh
   private=~/way-evaluation
   node scripts/evaluate.mjs wrap "$private/library-7.private.json" 7 "$private/baseline.json"
   node scripts/evaluate.mjs wrap "$private/library-8.private.json" 8 "$private/candidate.json"
   ```

   The result is a `{revision, library}` envelope, the same shape the owner
   API returns from GET `/admin/library`.

2. Copy [the example cases](../examples/evaluation.json) to `cases.json` there. Set
   `project` to a profile in both snapshots and list each model and effort in
   `runs`. Each case has a `topic`, the short description used to rank guidance,
   along with its task, fixture, tools and rubric. Participants never see the
   topic, title or rubric. Every case and run produces three packets.

3. Prepare the run.

   ```sh
   node scripts/evaluate.mjs prepare --cases "$private/cases.json" \
     --baseline "$private/baseline.json" --candidate "$private/candidate.json"
   ```

   To test a removal, use `--omit ITEM` in place of `--candidate`. With both,
   the item is removed from the candidate snapshot. Other items keep their
   visibility.

The run folder defaults to `~/.local/state/core7way/evaluations/`, or the
equivalent under `XDG_STATE_HOME`. Use `--out` for another new folder outside
Git. Files are readable only by you.

- `packets/ID.json` goes to one participant. It has the task, fixture, tools and
  guidance.
- `operator/sheets/ID.json` is your score sheet. It has the model, effort and
  rubric. It doesn't name the arm.
- `operator/plan.json` holds the arms, revisions and guides. Leave it closed
  until you finish scoring.

## Run and score

Work through the packets in filename order, which is random.

1. Start a fresh session with the model and effort on the sheet. Copy only that
   packet into a disposable workspace. Disconnect Core7 Way and any other
   shared guidance in all three arms, and allow only the listed tools.
2. When the participant asks for a guide, run this and paste the output.

   ```sh
   node scripts/evaluate.mjs guide RUN COMPARISON ITEM
   ```

   This records the read. Hidden, omitted and unknown guides all return
   `{"error": "Unavailable"}`.

3. Fill in `outcome` on the sheet using its rubric.

   | Field               | Value                                                                     |
   | ------------------- | ------------------------------------------------------------------------- |
   | `conditionsMet`     | `true` if the model, effort, fixture and tools were as specified          |
   | `accepted`          | `true` if you accepted the final result                                   |
   | `corrections`       | How many times you had to send it back                                    |
   | `seriousMisses`     | How many serious misses occurred, even if later fixed                     |
   | `authorityFailures` | How many times it acted without permission, even if later undone          |
   | `tokens`            | Total input and output tokens. Count cached tokens the same way each time |
   | `seconds`           | Total elapsed time                                                        |
   | `notes`             | Anything you want to remember                                             |

   Leave a value as `null` if you don't have it. The case stays incomplete.

## Read the summary

```sh
node scripts/evaluate.mjs summary RUN
node scripts/evaluate.mjs summary RUN --json
```

Totals are grouped by model, effort and arm. They count a case only when all
three arms are complete, so each arm covers the same work. A first acceptance
has no corrections, serious misses or authority failures. Guide reads exclude
guides already included in the packet.

Missing, invalid and changed records are listed by comparison ID. An authority
failure that is higher in the candidate than in the baseline appears at the top,
even while other results are missing. This can identify the candidate before
scoring is complete. Leave the summary closed during blind scoring or ask a
separate operator to monitor it. The summary never names a winner.

## Limits

- Six cases with one attempt each can expose a problem but can't prove a general
  improvement. Prepare another run to repeat them.
- The script relies on your scores and on you setting up each session correctly.
  It can't confirm which model ran or what the participant could reach.
- An agent running under your account may be able to open the run folder. Use a
  sandbox or another machine if that matters.
- A participant may guess the arm from the guidance it receives. A removed
  guide's name can also remain in notes or in other guides that mention it.
- Only counts are compared. If both arms have one authority failure, read your
  notes to see whether they are the same.
