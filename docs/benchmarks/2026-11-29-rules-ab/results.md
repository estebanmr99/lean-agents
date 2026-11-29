| Task | Mode | Pass Rate | Median In | IQR In | Median Out | Median Time | Cost |
|---|---|---|---|---|---|---|---|
| task0 | lean | 100% | 6478 | 99-6478 | 3 | 5216ms | $0.0000 |
| task0 | lean-full | 100% | 43 | 43-43 | 3 | 3839ms | $0.0000 |
| task4 | lean | 100% | 1611 | 1355-1654 | 522 | 7458ms | $0.0000 |
| task4 | lean-full | 100% | 1153 | 1061-1201 | 508 | 7787ms | $0.0000 |
| task6 | lean | 100% | 2889 | 2773-2941 | 791 | 11033ms | $0.0000 |
| task6 | lean-full | 100% | 9925 | 3737-11882 | 1151 | 14072ms | $0.0000 |
| task8 | lean | 100% | 981 | 422-1192 | 357 | 6009ms | $0.0000 |
| task8 | lean-full | 100% | 9579 | 1818-26002 | 308 | 7199ms | $0.0000 |

### Variants Comparison (Input Tokens)

| Task | lean | lean-full |
|---|---|---|
| task0 | 6478 | 43 |
| task4 | 1611 | 1153 |
| task6 | 2889 | 9925 |
| task8 | 981 | 9579 |
| **Fixed overhead vs baseline (task0)** | 6478 | 43 |

### Rules A/B (per-check)

| Variant | Task pass rate | no-filler | answer-first | report-change | Sum of median input | Delta vs lean |
|---|---|---|---|---|---|---|
| lean | 100% | 20/20 | 10/10 | 5/5 | 11959 | - |
| lean-full | 100% | 20/20 | 10/10 | 5/5 | 20700 | +8741 (73.1%) |

Verdict: **keep compressed**

Total cost: $0.0000
