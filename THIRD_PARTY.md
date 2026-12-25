# Third-party code

## cc-switch

The window uses parts of [cc-switch](https://github.com/farion1231/cc-switch), commit `22b5befb9417`.
Only the files below are taken from it. Comments are translated to English, and each copy says what was changed.
The name, the icon and the texts of cc-switch are not used.

| File here | Taken from | What was kept |
|---|---|---|
| `app/src/ui/page-tabs.tsx` | `src/components/ui/page-tabs.tsx` | The underline tabs, with a help text per tab |
| `app/src/ui/sliding-indicator.tsx` | `src/components/ui/sliding-indicator.tsx` | The sliding underline |
| `app/src/ui/checkbox.tsx` | `src/components/ui/checkbox.tsx` | The checkbox |
| `app/src/ui/hover-tip.tsx` | `src/components/ui/hover-tip.tsx` | The hover and keyboard tip |
| `app/src/ui/tooltip.tsx` | `src/components/ui/tooltip.tsx` | The tooltip |
| `app/src/lib/inputModality.ts` | `src/lib/inputModality.ts` | Telling keyboard from pointer use |
| `app/src/lib/utils.ts` | `src/lib/utils.ts` | Joining class names |
| `app/src/index.css` | `src/index.css` | The checkbox styles |
| `app/src-tauri/src/linux_rendering.rs` | `src-tauri/src/linux_rendering.rs` | The drawing fixes for Linux |
| `app/src-tauri/src/files.rs` | `src-tauri/src/config.rs` | The safe write: temporary file, then rename |
| `.github/workflows/build.yml` | `.github/workflows/release.yml` | The build matrix and the Linux packages. No signing, updating or publishing |

Their licence:

```
MIT License

Copyright (c) 2025 Jason Young

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
