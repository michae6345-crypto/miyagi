# miyagi.study/luke

A partner page for Luke Barousse's free YouTube courses (SQL, Python, Intermediate SQL, SQL for Data Engineering,
Excel, Power BI). One self-contained `index.html`: no build step, no external requests, no cookies or analytics.

It lists each course with its status, a **Copy video link** button (the learner pastes it into miyagi's "ask miyagi"
box), links to the video and Luke's course repo, and a Terminal download command for when GitHub stalls a browser
download (Luke hit this on Dec 16).

## Put it on the site

Copy `index.html` to `luke/index.html` in the miyagi.study Pages repo, the same way as `web/download/` (see its
README). It then lives at `https://miyagi.study/luke/`.

`?course=sql|python|intsql|sqlde|excel|pbi` highlights and scrolls to one course, for a link from one video.

## The config block

`window.MIYAGI_LUKE` near the top is the only thing to edit:

- `macUrl` must match `mac.url` in `web/download/index.html`.
- `courses[].status`: `ready` once a course is tested end to end, `beta` while it builds but checks are being tuned,
  `later` when it can't run on the Mac (Power BI Desktop is Windows only). Only Luke-approved courses should say `ready`.

## For Luke's site and video descriptions

These are for Luke to add if he wants to. We can't edit lukebarousse.com (Kajabi) ourselves.

Video description line:

```
🛠️ Do this course hands-on (free beta, Mac): https://miyagi.study/luke/?course=sql
```

Kajabi "Custom Code" block on a course page:

```html
<a href="https://miyagi.study/luke/?course=sql"
   style="display:inline-block;padding:12px 20px;border-radius:999px;background:#0b0b0c;color:#f4f4f5;
          font:600 15px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;text-decoration:none">
  Do this course hands-on in miyagi →
</a>
```

Swap `course=sql` for the course on that page.
