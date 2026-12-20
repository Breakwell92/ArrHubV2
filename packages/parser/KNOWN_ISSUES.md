# Known issues

The golden names in `fixtures/releases` that the parsers get wrong. `src/golden.test.ts` reads the ids
in this table. It fails when another name fails, and when one listed here starts to pass.

| Case              | Name                                                                 | What is wrong                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `radarr-43ee91a8` | `Movie.Name.2022.BluRay.1080p.H264.DTS[EN+ES].[EN+ES+IT]`            | The second list is read as audio too, so Italian is added. Nothing in the name says what that list is.                                           |
| `knaben-9a2dcf14` | `Frisco.King.S01E01.[...].1080p.AMZN.WEB-DL.DDP5.1.H.264-MeM.GP.mkv` | No group is found. Groups with a dot are read only when they are on the list of known ones, because other words also follow a group after a dot. |

## Not in the golden names

- A language in an episode title counts as audio: `Show.S02E01.The.Danish.Girl.1080p` gives Danish.
  DEV-351 can use the known episode titles.
- Years after 2050 are part of the title, as in Blade Runner 2099, so a film from then has no year.
