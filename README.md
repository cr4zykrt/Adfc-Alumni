# ADFC Alumni Portal

A web portal for the alumni of Asian Development Foundation College (ADFC). Graduates log in with their student number, find each other in a directory, update their employment status, and take part in a live chat and discussion boards. Administrators approve members and moderate the community.

The portal is part of the ADFC OneCampus platform and runs entirely on a local server, so **no internet connection is required**.

![Login](docs/screenshots/01-login.png)

## Features

- **Student-number login:** graduates sign in with only their student number. Administrators sign in with email and password.
- **Approval workflow:** students who have not graduated yet can sign in but stay *Pending* until an administrator approves or declines them.
- **Alumni directory:** search by name, job, company, industry, graduation year or program.
- **Graduate tracer:** members update their employment status and work history, and charts show employment by status, batch year and industry.
- **Live chat:** a group chat for approved members with replies, emoji, photos and unsend. Messages are stored in MySQL and refresh every 2 seconds.
- **Discussion boards:** topic posts with likes, comments, replies, edit history and notifications.
- **Announcements and events:** pinned announcements and events with RSVP.
- **Admin dashboard:** approve, decline or remove members, answer support messages, and export the alumni list and event attendees to Excel.
- **Moderation:** live chat and post moderation panels. Admins can mute a member from **posting** (new posts, chat, pins, event proposals) and **commenting** separately, or both, with an optional reason the member can see.
- **Offline fallback:** the site opens from the browser cache, and changes made while the server is unreachable are sent once it is back.

## Screenshots

### Member pages

**Overview**
![Overview](docs/screenshots/02-overview.png)

**My Profile**
![My Profile](docs/screenshots/03-my-profile.png)

**Tracer Hub**
![Tracer Hub](docs/screenshots/05-tracer-hub.png)

**Community: live chat**
![Live chat](docs/screenshots/06-community-chat.png)

**Community: discussion boards**
![Discussion boards](docs/screenshots/07-community-boards.png)

**Community: events**
![Events](docs/screenshots/08-community-events.png)

**Directory**
![Directory](docs/screenshots/09-directory.png)

### Admin pages

**Dashboard**
![Admin dashboard](docs/screenshots/10-admin-dashboard.png)

**Alumni Accounts** (approve or decline, with Graduated / Still studying badge)
![Alumni Accounts](docs/screenshots/11-admin-alumni-accounts.png)

**Graduates**
![Graduates](docs/screenshots/12-admin-graduates.png)

**Batches**
![Batches](docs/screenshots/13-admin-batches.png)

**Chat moderation**
![Chat moderation](docs/screenshots/14-admin-chat.png)

**Post moderation** (mute posting and commenting separately)
![Post moderation](docs/screenshots/15-admin-posts.png)

**Pins**
![Pins](docs/screenshots/16-admin-pins.png)

**Events**
![Events](docs/screenshots/17-admin-events.png)

**Support**
![Support](docs/screenshots/18-admin-support.png)

**Activity log**
![Activity log](docs/screenshots/19-admin-activity.png)

## Tech stack

- **Front end:** HTML, CSS and vanilla JavaScript, Chart.js and Lucide icons (bundled locally)
- **Back end:** PHP 7.4+ REST API with MySQL / MariaDB (PDO)
- **Offline support:** service worker
- **Server:** Apache (XAMPP)

## Project structure

```
index.html                    single-page front end
main.js                       page behaviour
api.js                        API client and offline queue
sw.js                         service worker
style.css                     styles
.htaccess                     Apache rules (protected folders, caching, security headers)
adfc_onecampus_alumni.sql     alumni database tables
api/index.php                 API entry point (and /api/health)
app/
  connect.php                 database credentials (not committed)
  config.sample.php           template for config.php
  routes_*.php                API routes
docs/screenshots/             README images
img/  vendor/                 images, fonts and libraries
```

## Database

The portal uses the shared **adfc-onecampus** database and reads people, programs and enrollments from the existing OneCampus tables.

| Data | Table |
|---|---|
| Student number and record status | `students` |
| Names and portal accounts | `users` |
| Program and batch year | `enrollments`, `programs`, `academic_periods` |
| Admin activity log | `activity_logs` (module code `alumni`) |
| Graduation year, job, approval, role | `alumni_profiles` |
| Work history, boards, notifications | `alumni_work_history`, `alumni_board_*`, `alumni_notifications` |
| Chat, mutes, support | `alumni_chat_messages`, `alumni_mutes`, `alumni_support_*` (created automatically) |

`alumni_mutes` has two switches per member, `no_post` and `no_comment`. If the table already exists from an older version, the two columns are added automatically the first time the portal runs. Existing mutes stay full mutes.

## Installation

1. Copy the project folder into `C:\xampp\htdocs`.
2. Start **Apache** and **MySQL** in the XAMPP Control Panel.
3. In phpMyAdmin, select the **adfc-onecampus** database and import `adfc_onecampus_alumni.sql`.
4. Edit `app/connect.php` and set `DB_HOST`, `DB_NAME`, `DB_USER` and `DB_PASS`.
5. Copy `app/config.sample.php` to `app/config.php` and set the secret key and admin emails.
6. Open `http://localhost/b3-alumni-tracer/` and check `http://localhost/b3-alumni-tracer/api/health`.

### Signing in

- **Graduates:** enter your student number. The student's record status must be `Graduated` to be approved automatically.
- **Other students:** they can sign in and wait for admin approval.
- **Administrators:** enter your email and password.

## Security

- `app/connect.php` and `app/config.php` contain secrets and are excluded by `.gitignore`. Never commit them.
- Do not commit database dumps. They contain personal data and password hashes.
- Set `'debug' => false` in `app/config.php` in production.
- `.htaccess` blocks web access to `app/` and to `.sql`, `.log` and `.env` files.
- Student-number login is intended for trusted networks. For public use, add a second check such as a birthdate or one-time code.