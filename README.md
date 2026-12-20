# Lagrange Product Intelligence

**How can a product analyst detect a change in buyer experience when the average rating barely moves?**

Consider two hypothetical listings with 100 ratings each. One has 100 four-star ratings. The other has 75 five-star ratings and 25 one-star ratings. Both average 4.0. Only the second has a substantial group of dissatisfied buyers. A dashboard that stores just the mean loses that distinction permanently.

Lagrange explores what a decision system can infer from incomplete marketplace observations. It preserves the distribution when available, tracks changes across snapshots and identifies the evidence a decision still needs.

## Reproduce the analysis

Use Node.js 22.5 or later for the core. These commands run locally from the repository root with synthetic inputs. No provider account is required.

```sh
npm --prefix core test
npm --prefix core run demo:samplebrand -- --out ./demo-output
node tools/synthetic-validation/run-tier-a.js
node tools/synthetic-validation/run-capabilities.js
node tools/synthetic-validation/run-invariants.js
```

Open the HTML file in `core/demo-output/` and compare it with the JSON contracts beside it. The [demo](core/demo/samplebrand-demo.js) creates a temporary database. The [validation harness](tools/synthetic-validation/README.md) constructs input populations and checks expected behavior through the application pipeline.

## Engineering contributions

- **A common evidence model.** [Connectors](core/src/connectors/) translate provider-specific observations into [domain objects](core/src/domain/). SQLite stores observations and analyses for comparisons over time.
- **Interpretable change detection.** The [trajectory analyzer](core/src/analysis/rating-trajectory.js) considers rating quality and the balance of positive and negative ratings. Review volume supplies context. The implementation declares materiality thresholds of 0.1 stars and 0.05 on the satisfaction scale. These are engineering choices that can be tested and revised.
- **Decisions with traceable support.** The [decision analyzer](core/src/analysis/decision-analyzer.js) combines time series, competitor comparisons and customer themes. Each decision can record evidence, confidence, missing inputs and the next information to collect.
- **Separation of computation and delivery.** The [application layer](core/src/application/) coordinates analysis and persistence. The [HTTP server](core/src/server.js) exposes the core to clients. The [web app](apps/web/) renders results. Optional [intelligence providers](core/src/intelligence/) sit behind a separate interface. Archived n8n workflows are inactive examples and require local configuration.

## Evaluation

The synthetic suite includes stable histories, hidden distribution shifts, contradictory signals, observation gaps and provider failures. A useful counterexample is a first observation with no history. It must yield an unavailable trajectory. Reporting a stable trajectory would imply a comparison that never happened.

| Offline suite | Observed result |
| --- | ---: |
| Controlled histories, 18 scenarios | 529 / 529 assertions |
| Customer themes, comparisons, decisions and provider behavior, 11 scenarios | 64 / 64 assertions |
| Cross-cutting invariants | 49 / 49 assertions |

These results describe the anonymized snapshot on Node.js 26.15.0. They measure agreement with specified behavior on constructed inputs. Predictive accuracy, causal effects and commercial impact remain unmeasured.

## Open research questions

1. How sensitive are trajectory labels to rounding, missing snapshots and the choice of materiality thresholds?
2. How often do distribution-aware signals detect changes that a mean-only baseline misses at the same false-positive rate?
3. Can independent reviewers agree on which missing evidence would most improve a decision?

A follow-up evaluation could vary sample size and missingness independently, reserve unseen synthetic populations for testing and report detection rates alongside false alarms and abstentions.

## Snapshot notes

This is an anonymized recovery of a source archive. Sample identifiers and configuration names have changed. Historical deployment notes describe an earlier environment. The archive contains no original Git history. See the [core guide](core/README.md) for implementation details and the [archived technical README](docs/TECHNICAL-README.md) for the original workflow architecture.
