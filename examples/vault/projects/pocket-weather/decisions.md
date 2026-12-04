# Decisions

One line each: date · decision — why.

- 2026-10-02 · Open-Meteo as the forecast API — free, no key, good European coverage
- 2026-11-18 · Cache in IndexedDB, not localStorage — forecasts are 40 KB and localStorage blocks the main thread
