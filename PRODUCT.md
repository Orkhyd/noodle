# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** people of the class who publish a project. They want it on the page fast and without effort, either with the form or by asking their own AI (confirmed 2026-12-22).
- **Secondary:** people of the class who browse, open the projects of others and follow some of them. No account needed.
- **Admin:** one person, who accepts or refuses requests to join, can correct a displayed name, and can edit or remove any project.
- **Situation:** mostly on a phone, from a link shared in a group or from the installed app. The computer comes second (confirmed 2026-12-22).

## Product Purpose

One page where a class puts its projects: websites, games, Claude artifacts, browser extensions, mobile apps, code repositories. Projects stay hosted wherever they are; Noodle keeps the link, a short description and a picture.

Success, in the owner's words (confirmed 2026-12-22):

- most of the class has added at least one project;
- people open each other's projects and come back for what is new;
- people follow projects, and authors announce their versions.

Being a showcase for people outside the class was offered as a goal and not chosen.

## Positioning

- An address is enough: Noodle takes the picture of the site itself, and copies the screenshots and the trailer picture of an itch.io game.
- Each person can connect their own AI (Claude, Claude Code, ChatGPT, Cursor…), then ask it to add a project, update it or announce a version. There is no key to copy, and the AI only sees and changes the projects of the person who connected it.
- Anyone can follow a project without an account, and is notified of each version even when the site is closed.

## Operating Context

- Browsing is open to anyone who has the address; search engines are asked not to index it. Adding needs a Google sign-in and, the first time, the admin's approval.
- Authors come back to change a project, invite co-authors, replace the picture and announce a version.
- The site can be installed on a phone. On iPhone and iPad, notifications only work once it is on the home screen.
- It runs in Docker on the owner's own server, at https://noodle.orkhyd.com. `docs/hosting.md` describes how it runs and how it is updated.

## Capabilities and Constraints

- **Publishing:** address, title, description, details, up to 5 tags, tool used, repository, co-authors, up to 6 own pictures shown in a carousel. Only the first author and the admin choose the team and remove the project.
- **Browsing:** search, filter by tag, preview of the selected project, marks for what is new since the previous visit.
- **Theme:** light, dark, or the one of the device. The choice stays in the browser. The button is in the header on a computer, on « Ton compte » on a phone.
- **Privacy:** the class sees first names only, with up to three letters of the family name when two people share one. Full names and e-mail addresses are for the admin. People choose the name shown.
- **Same rules everywhere:** the form and the AI go through the same checks.
- **Pictures by the AI:** it is told which screens to show, then takes them itself or has Noodle photograph pages.
- **Pictures can be missing:** some sites, claude.ai among them, turn automated browsers away. A project must still look complete without one.
- **Technical:** Node runs the TypeScript directly, with no build step and no framework in the browser. The content security policy forbids inline styles and scripts, and external assets.
- **Undecided:** whether to add an invitation link, reactions to projects, and a way to delete one's own account.

## Brand Commitments

- The name is Noodle. `public/favicon.svg` is the icon in use.
- The site speaks French, says « tu », and uses short everyday sentences. The code is in English.
- Vocabulary in use: « projet », « version », « suivre », « Mon IA », « Personnes », « Ton compte », « Prénom affiché ».

## Evidence on Hand

- On 2026-12-22 the live site held 3 projects, all by the owner, who was preparing to open it to the class.
- There are no testimonials, visit counts or adoption figures. Do not invent any.

## Product Principles

1. Adding a project is the shortest path on the site: an address and a title are enough, everything else can wait.
2. What is typed once is not asked twice: Noodle finds the picture and the obvious tags by itself, and the AI can fill in the rest.
3. Phone first: whatever matters is reachable and readable there before anywhere else.
4. Looking stays free: no account to browse, open or follow.
5. Give a reason to come back: what is new since the last visit is always easy to see.

## Accessibility & Inclusion

No standard has been set (open). Today the main pages fit a width of 320 px, keyboard focus is visible, and the animated preview honours reduced motion.
