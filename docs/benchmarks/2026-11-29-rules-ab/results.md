| Task | Mode | Pass Rate | Median Prompt | IQR Prompt | Uncached In | Median Out | Median Time | Cost |
|---|---|---|---|---|---|---|---|---|
| task0 | lean | 100% | 6478 | 6478-7267 | 6478 | 3 | 5216ms | $0.0000 |
| task0 | lean-full | 100% | 7467 | 7467-7467 | 43 | 3 | 3839ms | $0.0000 |
| task4 | lean | 100% | 31563 | 23115-32118 | 1611 | 522 | 7458ms | $0.0000 |
| task4 | lean-full | 100% | 32129 | 31921-39728 | 1153 | 508 | 7787ms | $0.0000 |
| task6 | lean | 100% | 55653 | 53973-63869 | 2889 | 791 | 11033ms | $0.0000 |
| task6 | lean-full | 100% | 54981 | 54699-73834 | 9925 | 1151 | 14072ms | $0.0000 |
| task8 | lean | 100% | 30165 | 14758-30376 | 981 | 357 | 6009ms | $0.0000 |
| task8 | lean-full | 100% | 33818 | 32363-74130 | 9579 | 308 | 7199ms | $0.0000 |

### Variants Comparison (Prompt Tokens)

| Task | lean | lean-full |
|---|---|---|
| task0 | 6478 | 7467 |
| task4 | 31563 | 32129 |
| task6 | 55653 | 54981 |
| task8 | 30165 | 33818 |
| **Fixed overhead vs baseline (task0)** | 6478 | 7467 |

### Rules A/B (per-check)

| Variant | Task pass rate | no-filler | answer-first | report-change | Sum of median prompt tokens | Sum of median uncached input | Delta vs lean |
|---|---|---|---|---|---|---|---|
| lean | 100% | 20/20 | 10/10 | 5/5 | 123859 | 11959 | - |
| lean-full | 100% | 20/20 | 10/10 | 5/5 | 128395 | 20700 | +4536 (3.7%) |

Verdict: **keep compressed**

Total cost: $0.0000
