# Mobile screen map (Eklavya / Vidya frontend)

Navigation is defined in `src/config/navigation.js`. Bottom tabs, drawer, and titles should stay in sync with that file.

## Primary tabs (bottom bar)

| Tab        | Route              | Screen content                                      |
|------------|--------------------|-----------------------------------------------------|
| Home       | `/`                | Greeting, banner slot, quick links, course carousel |
| My Zone    | `/dashboard`       | Progress, stats, analytics, bookmarks, tags        |
| Live       | `/courses` (+ related) | All courses; tab also highlights category courses and player |
| Settings   | `/settings/profile`| Profile, display, teaching, admin (role-based)      |
| WhatsApp   | external           | Opens `BRAND.whatsappUrl` when configured           |

Bottom bar is **hidden** on `/login` and `/course/play/*` (player).

## Drawer menu (hamburger)

| Section   | Item          | Route                 |
|-----------|---------------|------------------------|
| Main      | Home          | `/`                    |
| Main      | My Zone       | `/dashboard`           |
| Main      | All Courses   | `/courses`             |
| Explore   | Categories    | `/categories`          |
| Explore   | Instructors   | `/instructor`          |
| Account   | Settings      | `/settings/profile`    |
| Footer    | Log out       | (auth logout)          |

## Secondary screens (no bottom tab; back + title header)

| Route                 | Header title              | Content                          |
|-----------------------|---------------------------|----------------------------------|
| `/category/:id`       | Category name (API)       | Courses in that category       |
| `/courses/:id`        | Course name (API)         | Course detail, lectures, files |
| `/instructor/:id`     | Instructor name (API)     | Instructor profile + courses |
| `/course/play/:id`    | Course name + progress    | Video / file player, playlist  |
| `/login`              | (none — branded login)    | Username / password            |

## Header patterns

- **Home:** menu · logo + brand · notifications bell
- **Other:** back · menu · centered title · account icon (or player progress %)