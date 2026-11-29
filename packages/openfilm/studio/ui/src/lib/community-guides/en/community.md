# Sharing with the Community

The Community is where people share what they make for OpenFilm: films others can open as their own, skills that teach
an agent a kind of film, workbenches and connectors (plugins), and assets such as templates, transitions, sounds and
music. Everything is shared from inside OpenFilm. You need an OpenFilm account; you do not need GitHub.

## Your page

The first time you share, you pick your name in the Community: 3 to 30 lowercase letters and digits, words joined by
single underscores (`river_chen`), with at least one letter. Capitals are the same name (`@River_Chen` is `@river_chen`),
and names with "openfilm" in them are kept for OpenFilm. Your page is at `openfilm.dev/@<name>`, and it shows what you shared, how many people use it, and a line
about you, with what you do, where you are, your other pages, and how many people follow you. Your @name is
who you are in the Community; follow other makers from their pages to see who is making what.

You can change your name once every 30 days. Links to your old name keep working, and nobody else can take it.

## Likes, saves, comments and notifications

On the page of a skill, a plugin, a pack or a film, in OpenFilm, you can like it, save it to come back to (in Saved,
only you see it) and comment on it, or reply to a comment. The bell at the top of the Community tells you when
someone follows you, comments on what you shared or replies to your comment. There are no private messages: what is
said is said on the thing, for everyone. Comments follow the [Community guidelines](/docs/community/guidelines/).

## What you can share

| What | How | Licence |
| --- | --- | --- |
| A film | In Studio, the project menu's **Share to the Community…**, or **Publish** on the Community page. Its edit always goes; its canvas and the rest of its media when you choose. | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): anyone may open it, change it and share what they made, saying where it came from |
| A skill, workbench or connector | **Publish** on the Community page: pick one of your own, or give a public GitHub repository and the folder in it. | The licence its files give; [MIT](https://opensource.org/license/mit) when they give none |
| Templates, text, stickers, effects, transitions, filters, sounds, music | Right-click a file or a folder in your library and choose **Share to the Community**. | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/): anyone may use them for anything, without credit |

Share only what is yours to share in that way: your own work, or work already released under a licence that allows it,
whose source you can show. Generated work is welcome; say which tool made it.

From the command line, check a skill or plugin folder first, then share it:

```bash
npx openfilm publish ./my-skill
npx openfilm publish ./my-skill --share
```

The check runs the same scan the Community runs, and says what it found. `--share` sends it for review with the
account you are signed in with.

## Review

What runs code is read by a person before it is public; plain media is checked and listed at once.

1. **Checks, at once.** Every file is scanned. A compiled program, a link that points elsewhere, or an install script
   is refused on the spot, saying why. Anything that holds code (any file that is not text, a picture, `openfilm.json`,
   a plugin's `plugin.json`, or an `mcp.json` whose servers are all reached at an address) is marked, so people see it
   before they add it.
2. **Pictures, videos and sounds** (a pack, or files on their own) are listed as soon as their files are in and pass
   these checks. A reviewer looks at them afterwards, and anything reported is read at once.
3. **Films, skills and plugins** run code (a film is web pages). A model reads them against the
   [review standard](/docs/community/review-standard/) and leaves the reviewer what it found; it decides nothing. A
   person approves the first version, or declines it and says why. The Community answers within 48 hours.

How each submission is going shows in **Creator Studio › Content**, and the bell tells you when it is decided. Once it
is approved it is listed at once: on your page, in the Community in everyone's OpenFilm, and on
[openfilm.dev/community](/community/).

## A new version

Share it again under the same name; everyone keeps the version listed now until the new one is. A later version of a
film, skill or plugin is read by the model first, what changed before the rest: it goes live by itself only when the
model approves it and finds nothing a person must see (more permissions or hosts than before, anything serious, a part
too long to read). Anything else waits for a person, and a version that asks for more permissions waits in the app for
each person's agreement too. Something the Community took down never goes live again by itself: a person decides.

## Taking something back

Under **Your submissions**, take back anything you shared. One in review is no longer reviewed; one listed leaves the
Community at once. Films already made with it are not changed.

## Rules

- [Community guidelines](/docs/community/guidelines/): what can be shared, and how we treat each other.
- [Developer policy](/docs/community/developer-policy/): what skills and plugins must do, and never do.
- [Licensing](/docs/community/licensing/): one rule for code, one for films, one for assets.
- [Review standard](/docs/community/review-standard/): exactly what reviewers look for.
- [Takedown and appeals](/docs/community/takedown-and-appeals/): what happens when something is wrong.

To report something listed, email [support@openfilm.dev](mailto:support@openfilm.dev) with its link; for a security
problem, put "Security" in the subject.
