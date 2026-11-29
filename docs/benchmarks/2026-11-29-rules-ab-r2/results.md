| Task | Mode | Pass Rate | Median Prompt | IQR Prompt | Uncached In | Median Out | Median Time | Cost |
|---|---|---|---|---|---|---|---|---|
| task0 | lean | 100% | 7267 | 7267-7267 | 7267 | 3 | 3013ms | $0.0000 |
| task0 | lean-full | 100% | 7467 | 7467-7467 | 7467 | 3 | 3011ms | $0.0000 |
| task4 | lean | 100% | 38757 | 31488-39133 | 8549 | 584 | 8533ms | $0.0000 |
| task4 | lean-full | 100% | 39974 | 23951-40994 | 8738 | 668 | 9887ms | $0.0000 |
| task6 | lean | 100% | 62124 | 52029-62530 | 9794 | 996 | 12523ms | $0.0000 |
| task6 | lean-full | 100% | 62432 | 55156-65386 | 10090 | 768 | 11613ms | $0.0000 |
| task8 | lean | 100% | 31447 | 25223-34494 | 9175 | 264 | 6578ms | $0.0000 |
| task8 | lean-full | 100% | 31222 | 30870-74085 | 9127 | 377 | 7578ms | $0.0000 |

### Variants Comparison (Prompt Tokens)

| Task | lean | lean-full |
|---|---|---|
| task0 | 7267 | 7467 |
| task4 | 38757 | 39974 |
| task6 | 62124 | 62432 |
| task8 | 31447 | 31222 |
| **Fixed overhead vs baseline (task0)** | 7267 | 7467 |

### Rules A/B (per-check)

| Variant | Task pass rate | no-filler | answer-first | report-change | Sum of median prompt tokens | Sum of median uncached input | Delta vs lean |
|---|---|---|---|---|---|---|---|
| lean | 100% | 20/20 | 10/10 | 5/5 | 139595 | 34785 | - |
| lean-full | 100% | 20/20 | 10/10 | 5/5 | 141095 | 35422 | +1500 (1.1%) |

Verdict: **keep compressed**

Total cost: $0.0000
