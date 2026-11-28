| Task | Mode | Pass Rate | Median In | IQR In | Median Out | Median Time | Cost |
|---|---|---|---|---|---|---|---|
| task0 | baseline | 100% | 5911 ★ | 5911-5911 | 3 | 2475ms | $0.0000 |
| task0 | lean | 100% | 7267 ★ | 7267-7267 | 3 | 2865ms | $0.0000 |
| task4 | baseline | 100% | 7354 ★ | 7329-7458 | 498 | 5874ms | $0.0000 |
| task4 | lean | 100% | 8517 ★ | 8311-8706 | 425 | 5862ms | $0.0000 |
| task6 | baseline | 100% | 8796 ★ | 8708-8915 | 926 | 9363ms | $0.0000 |
| task6 | lean | 100% | 10254 ★ | 10162-10353 | 1196 | 14763ms | $0.0000 |
| task8 | baseline | 100% | 32436 ★ | 31617-33381 | 393 | 7978ms | $0.0000 |
| task8 | lean | 100% | 9221 ★ | 8825-9480 | 345 | 8152ms | $0.0000 |

### Variants Comparison (Input Tokens)

| Task | baseline | lean |
|---|---|---|
| task0 | 5911 | 7267 |
| task4 | 7354 | 8517 |
| task6 | 8796 | 10254 |
| task8 | 32436 | 9221 |
| **Fixed overhead vs baseline (task0)** | 0 | 1356 |

lean vs baseline: input tokens -4.1% (median over tasks)

Total cost: $0.0000
