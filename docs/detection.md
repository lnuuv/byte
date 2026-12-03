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
| Sapling (`DETECTION_PROVIDER=sapling`) | `POST https://api.sapling.ai/api/v1/aidetect`, key as `Authorization: Bearer`, body `{text, sent_scores: true, zero_retention: true, lang?, version?}`; response `score` (0–1 document AI score, threshold 0.5), `ai_fraction` (share of the text in sentences scoring ≥ 0.5), `verdict` (`ai/mixed/human`), `sentence_scores[] {score, sentence, start, end}` (code-point offsets), `low_confidence` + `low_confidence_reasons` (`short_text`, `list_format`), `version`, `language` — per the official API reference. Limit 200,000 characters per request; free keys get 50,000 characters/day and 250,000/month. `zero_retention` asks Sapling to keep no copy of student text (so identical re-runs are billed again). | 16 languages incl. Arabic (multilingual model `ml…`; the platform passes `lang=ar` for Arabic text). **Sapling documents lower recall for Arabic** — a low score is weaker evidence of human authorship; shown as a warning. | Implemented; requires `SAPLING_API_KEY` (optional `SAPLING_MODEL_VERSION`) |
| Self-hosted ai-text-detector (`aidet`) | `POST {AIDET_URL}/api/detect {text, min_words}` → `verdict`, `share_words`, `paragraphs[] {label, score, sentences[]}` | English academic text | Adapter implemented against the documented API; requires deploying that service (GPU recommended) |

Mapping to the platform's classes: `ai → ai_associated`, `human → human_associated`,
`mixed → mixed`; GPTZero `reject` confidence, a missing or `insufficient_text` Sapling verdict and the
self-hosted "too short / inconclusive / possible detector-guided revision" verdicts → `inconclusive`.

Sapling reports a single document score, not class probabilities: the platform stores it as the AI
score (`scoreSemantics: ai_score`) with `ai_fraction` beside it, and never derives a "human"
percentage from it. Sapling returns no paragraphs, so paragraphs are rebuilt from line breaks and
labelled as derived; sentences scoring ≥ 0.5 (Sapling's documented threshold) are highlighted.
Sapling's low-confidence reasons are added to the analysis warnings.

## Input rules

Minimum 40 words (below 150 words the result is flagged as low reliability); maximum per provider.
Mixed-language and non-English text produce explicit warnings.

## Evaluating accuracy

No accuracy figures are claimed. To evaluate on your context, assemble a labelled set (human-written
student work collected under supervision, AI-generated texts for the same prompts, and mixed
documents) in Arabic and English, run each through the configured provider, and record false
positives/negatives per language and length band. Keep the dataset and the exact provider
`version` with the results so the evaluation is reproducible.
