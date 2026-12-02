# AI-content detection

## Principles

* The detector is a **signal**, never proof of authorship or misconduct. The UI, the explanation
  and both AI agents state this and never accuse a student.
* The AI (Gemini) never classifies text and never produces percentages. It may only explain a
  stored provider result, receiving the normalised numbers and highlighted sentences.
* The raw provider response is stored verbatim (`detection_analyses.raw_response`) for audit.
* Fields derived by the platform (e.g. mean sentence probability per paragraph) are labelled as such.

## Providers

| Provider | Contract | Languages | Status |
|---|---|---|---|
| GPTZero (`DETECTION_PROVIDER=gptzero`) | `POST https://api.gptzero.me/v2/predict/text`, header `x-api-key`, body `{document, modelVersion?}`; response `documents[0]` with `predicted_class`, `class_probabilities`, `confidence_category` (`high/medium/low/reject`), `paragraphs[]` (sentence ranges), `sentences[]` (`generated_prob`, `highlight_sentence_for_ai`, `should_mask`) — per the official API reference. Limit 150,000 characters on API plans. | Language auto-detected; non-English uses the provider's multilingual model. **Arabic accuracy is not documented.** | Implemented; requires `GPTZERO_API_KEY` |
| Self-hosted ai-text-detector (`aidet`) | `POST {AIDET_URL}/api/detect {text, min_words}` → `verdict`, `share_words`, `paragraphs[] {label, score, sentences[]}` | English academic text | Adapter implemented against the documented API; requires deploying that service (GPU recommended) |

Mapping to the platform's classes: `ai → ai_associated`, `human → human_associated`,
`mixed → mixed`; GPTZero `reject` confidence and the self-hosted "too short / inconclusive /
possible detector-guided revision" verdicts → `inconclusive`.

## Input rules

Minimum 40 words (below 150 words the result is flagged as low reliability); maximum per provider.
Mixed-language and non-English text produce explicit warnings.

## Evaluating accuracy

No accuracy figures are claimed. To evaluate on your context, assemble a labelled set (human-written
student work collected under supervision, AI-generated texts for the same prompts, and mixed
documents) in Arabic and English, run each through the configured provider, and record false
positives/negatives per language and length band. Keep the dataset and the exact provider
`version` with the results so the evaluation is reproducible.
