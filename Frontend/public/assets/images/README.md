# Offline Raster Images Drop-In Folder

Download optional high-resolution raster images directly into this folder using the exact filenames below.
`<OfflineImageSlot />` loads these locally with zero network requests and gracefully falls back to the bundled theme-aware SVG in `../svg/` whenever a file is absent.

| Filename | UI Screen | Bundled SVG Fallback | Aspect Ratio / Recommended Size |
|---|---|---|---|
| `overview-banner.jpg` | `OverviewScreen` header | `analytics-crest.svg` | 16:9 / 1280×720 |
| `tasks-empty.jpg` | `TaskManagerScreen` empty state | `empty-tasks.svg` | 3:2 / 900×600 |
| `skills-empty.jpg` | `SkillsScreen` empty state | `empty-skills.svg` | 3:2 / 900×600 |
| `learning-empty.jpg` | `LearningHistoryScreen` empty state | `empty-skills.svg` | 3:2 / 900×600 |
| `diary-header.jpg` | `DiaryScreen` context card | `empty-diary.svg` | 3:2 / 900×600 |
| `roadmap-hero.jpg` | `RoadmapScreen` empty state | `empty-roadmap.svg` | 3:2 / 900×600 |
