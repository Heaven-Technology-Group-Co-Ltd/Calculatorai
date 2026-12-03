# Formula history restore (F01)

- Base: `main` at `530ca4c`. Work isolated on `mana/fix-formula-history`; no push or deploy.
- History writes no longer reset input state. A history selection sets a new revision for just that formula; its card opens with the selected inputs. Same-row selection reapplies values, and clearing history does not discard live edits.
- Component-flow tests use mocked hooks/history, fail against the baseline, and pass against Web and Desktop implementations. Root test suite: 341 passed. Web TypeScript and Next.js build passed; Desktop TypeScript and Vite build passed.
- The Next.js build logged the existing missing Better Auth secret warning while completing without a production secret. No live browser, packaged WebView, server, or production service was used.
