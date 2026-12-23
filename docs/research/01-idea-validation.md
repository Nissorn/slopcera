# Slopsera idea validation

Scope: idea validation only, for the ForgeHacks December 2026 hackathon (AI + Education track). Hosting and the AI pipeline are covered in other research files.

Every factual claim links to a page opened during this research on 2026-12-23. Claims marked "unverified" or "guess" were not confirmed from a primary source. Source text was paraphrased for licensing compliance.

## Verdict

The idea fits the track and the rubric, and one part of it is plausibly new: a learner-facing verification report that ties each lesson claim, equation, and quiz key to a source span and to a deterministic check. Most of the rest already exists in shipped products. Source-grounded quizzes, shareable study sets, "explain why I got this wrong", highlight-to-explain, background-adapted lessons, and MCP course publishing are all live elsewhere (table below).

The biggest problem is time. As of 2026-12-23 13:24 ICT, about 4 days and 10 hours remain before the deadline, not a week. The current scope is a platform with roughly eight features. It needs to shrink to one compiler, one verifier, and one quiz loop.

## Hackathon facts

Source: the [Devpost overview](https://forgehacks-december-2026.devpost.com/) and [rules](https://forgehacks-december-2026.devpost.com/rules). Both pages sit behind a Cloudflare check, so plain fetches return 403. A real browser loaded them.

### Dates

- The submission period runs from 2026-12-20 12:00 PM ET to 2026-12-27 12:00 PM ET. Devpost shows the deadline as 2026-12-28 12:00 AM GMT+7, which is the same instant.
- Judging runs 2026-12-28 to 2027-01-02. Winners are announced 2027-01-03 at 3:00 PM ET.
- On 2026-12-23 the overview page showed "4 more days to deadline".

### Eligibility and rules

- Entrants must be current students aged 13 or older. Teams have 1 to 4 people, and solo entries are allowed.
- The project must be substantially created during the event. A pre-existing project is eligible only if the submission states what was added during the event. Projects from ForgeHacks Online 2026 (October) need significant, described new work.
- AI coding tools such as Copilot, ChatGPT, and Claude are allowed. Judges score the project's own use of AI separately, under technical implementation.
- Open-source libraries, public datasets, and pre-trained models are allowed.
- Each team gets one submission. If a team submits several, only the latest is judged.
- The Slopsera workspace was empty and not a git repository on 2026-12-23 (measured with `ls` and `git log`). That makes the "built during the event" claim simple, as long as no older code is copied in.

### Required deliverables

- A title, a short description, and one track selection.
- A public demo video of 3 minutes or less on YouTube, Vimeo, or a similar site. It must show the problem and how the project works.
- A GitHub repository with source code and a clear README. It can be public or shared privately with team@forgehacks.dev.
- A written description that covers the problem and target users, the technical approach and AI use, the real-world impact, and any pre-existing work.
- Screenshots, an architecture diagram, or a deployment link are recommended.
- A submission missing the video or the code is not eligible for judging.

### Judging criteria

The five criteria are weighted equally.

1. Real-world impact and relevance. The project must fit the chosen track.
2. Technical implementation and AI use. This covers quality, depth, correctness, and "thoughtful integration of AI (not just a wrapper)".
3. Innovation and creativity.
4. Execution and completeness. This covers the working demo, polish, usability, and how much was shipped during the event.
5. Presentation and communication. This covers the video, README, and written description.

### Track

AI + Education asks for projects that use AI to help people learn. The page gives personalized tutors, accessibility tools, study aids, and teacher time-savers as examples. Slopsera fits as a study aid. The track prize goes to the best project in the track outside the overall top three. It is a certificate plus sponsor perks, not cash.

The Vixentio Prize ($100 cash) rewards the best use of several AI agents working together, either in how the team built the project or in what the project itself coordinates. A multi-step compiler plus critic could qualify. Whether judges would count it is a guess.

## What won in October

The ForgeHacks Online 2026 [project gallery](https://forgehacks-2026.devpost.com/project-gallery) is the best available signal of what these judges reward. Many gallery entries carry a "Winner" label that is only the "All Participants" badge, so the label alone does not mean a project placed.

- [Prakira](https://devpost.com/software/prakira) won 1st place. It turns weather forecasts into household actions, and its design rule is that the AI writes the action while code supplies every number. Its write-up reports measured pass rates, lists what was not measured, and includes a disclosure section. Its central lesson applies directly to Slopsera. Their verifier once passed a wrong sentence with a "verified" badge, so they removed the model from the numbers altogether instead of checking the model's numbers.
- [Tessera](https://devpost.com/software/tessera-mpiub0) is Slopsera's nearest neighbor from the same hackathon. It turns a textbook PDF into a prerequisite graph. Its second-tier MCQ distractors stand for documented misconceptions mapped to upstream prerequisites. It explains concepts through a hobby analogy and cites the textbook via RAG. Its page shows only the "All Participants" badge, so I infer it did not place.
- [ConceptMap AI](https://devpost.com/software/conceptmap-ai-7xj16z) turns lecture notes and PDFs into flowcharts, mind maps, and practice quizzes. It also shows only the participation badge.

The pattern in this one data point is clear. The judges rewarded a project whose AI was boxed in by deterministic code and which reported honest numbers. A project with the same misconception-distractor idea as Slopsera did not place. Whether any October judges are on the December panel is unverified.

## Competitors and nearest neighbors

"Not found" means the feature did not appear on the pages I read. It does not prove the product lacks it.

| Product | What overlaps with Slopsera | Shareable course or quiz | Per-option misconception notes | Learner-facing verification report | Agent or MCP import | Sources |
| --- | --- | --- | --- | --- | --- | --- |
| Gemini Notebook (NotebookLM until 2026-07-16) | Flashcards and quizzes grounded only in uploaded sources. An "explain" button says why a quiz answer was wrong, with citations to the source. Learning Guide tutoring. Curated OpenStax notebooks. Google reports more than 30M users. | Yes, by link | Partly. It explains a wrong answer on demand. Precomputed, reviewed notes per option were not found. | Not found. It shows citations, not a check result per claim. | Not found | [blog.google 2025-09](https://blog.google/innovation-and-ai/models-and-research/google-labs/notebooklm-student-features/), [Workspace update](https://workspaceupdates.googleblog.com/2025/09/flashcards-quizzes-reports-notebook-lm-google-education.html), [rename post](https://blog.google/innovation-and-ai/products/gemini-notebook/notebooklm-gemini-notebook/) |
| Google Learn Your Way (Labs) | Closest to the course compiler. It rewrites a textbook PDF to the learner's grade and interests, then generates immersive text, section quizzes, slides, audio lessons that voice misconceptions, and mind maps. Quizzes send students back to the sections where they struggled. Expert raters scored 0.85 or higher on its pedagogy criteria. An efficacy study found 11 points higher retention. A nonprofit version takes PDFs, tailors to role and background, and gives cited answers. | Yes, a learning link (nonprofit page) | Not found | Not found | Not found | [Research blog](https://research.google/blog/learn-your-way-reimagining-textbooks-with-generative-ai/), [Keyword post](https://blog.google/outreach-initiatives/education/learn-your-way), [nonprofits help](https://support.google.com/nonprofits/answer/18866285), [tech report](https://arxiv.org/abs/2509.13348), [RCT](https://arxiv.org/abs/2509.18664) |
| Oboe | Turns a prompt into a course with chapters, embedded quizzes and flashcards, and STEM visuals. The learner can state their background. Its marketing says nothing should feel like "AI slop". It raised a $16M Series A led by a16z. | Yes, free sharing | Not found | Not found | Not found. A third-party API profile exists but is unverified. | [all-new Oboe](https://oboe.com/blog/introducing-the-all-new-oboe), [four new features](https://oboe.com/blog/v4) |
| Gemini Guided Learning | Makes study guides from uploaded course material and checks understanding step by step. Added to Google Classroom assignments in 2026-11. | Via Classroom | Not found | Not found | Not found | [Keyword explainer](https://blog.google/products-and-platforms/products/gemini/guided-learning-google-gemini/) |
| ChatGPT study mode | Takes uploaded notes or PDFs, quizzes one question at a time, and explains why an answer is right or wrong. Available on all plans. | No, chat only | On demand in chat | Not found | Not found | [OpenAI help](https://help.openai.com/en/articles/11780217-using-study-mode-in-chatgpt) |
| Claude learning mode | Socratic guidance inside Projects, sold to universities through Claude for Education. | No | Not found | Not found | Not found | [Anthropic announcement](https://www.anthropic.com/news/introducing-claude-for-education) |
| Coursera Coach | In-course assistant that gives explanations, summaries, and practice questions anchored in Coursera content. Needs Coursera Plus. | Platform courses only | Not found | Not found | Not found | [Coursera Coach page](https://www.coursera.org/explore/coach/) |
| Khanmigo | Teachers generate targeted MCQs with Gemini, then review and curate them before assigning. Assignments come with structured reports. It also generates interactive diagrams. | Assigned by teachers | Not found | Not found | Not found | [Khan Academy blog](https://blog.khanacademy.org/new-ai-tools-bring-interactive-diagrams-and-targeted-practice-thanks-to-khan-academys-partnership-with-google-org/) |
| Eedi | A decade of diagnosing math misconceptions with diagnostic MCQs whose distractors map to misconceptions. Its NeurIPS 2020 dataset has 20M+ answers. | School product | Yes, its core | Not found | Not found | [eedi.com](https://www.eedi.com/), [NeurIPS 2020 challenge](https://arxiv.org/abs/2007.12061) |
| StudyFetch | Turns uploads into notes, flashcards, quizzes, and a tutor called Sparky. The site claims 9M+ users and links to "Verified Question Banks". | Not found | Not found | The "verified" banks page returned 403, so its contents are unverified. | Not found | [studyfetch.com](https://www.studyfetch.com/) |
| Mindgrasp | Turns uploads into quizzes, flashcards, and practice tests. Its tutor explains what you got wrong. Integrates with Canvas and Blackboard. | Not found | On demand | Not found | Not found | [learning tools page](https://www.mindgrasp.ai/learning-tools) |
| Explainpaper | Highlight confusing text in a paper and get a simple explanation. Claims 400k+ researchers. This duplicates the cross-domain explainer. | No | n/a | Not found | Not found | [explainpaper.com](https://www.explainpaper.com/) |
| alphaXiv | Select text in any paper to ask AI about it. Notes support Markdown and LaTeX. Chat can compare papers. | Library | n/a | Not found | Not found | [Chrome Web Store](https://chromewebstore.google.com/detail/alphaxiv-understand-resea/liihfcjialakefgidmaadhajjikbjjab) |
| SciSpace Chat PDF | Citation-backed answers, explanations of highlighted text, and section summaries. | No | n/a | Not found | Not found | [Chat PDF page](https://scispace.com/chat-pdf) |
| Elicit Reports | Every claim links to the exact supporting quote, and every step is auditable. This is the closest existing UI to a verification report, but for research synthesis, not teaching. | Shareable reviews | n/a | Claim-to-quote links | Has an API | [Elicit Reports](https://elicit.com/solutions/reports) |
| Consensus | Every answer is tied to real papers. The Consensus Meter shows how the evidence leans. | Library sharing | n/a | Not found | API and MCP integrations | [Consensus FAQ](https://help.consensus.app/en/articles/10073509-faqs) |
| Scholarcy | Turns papers into summary flashcards with key findings and concepts. | Export | n/a | Not found | Not found | [scholarcy.com](https://www.scholarcy.com/) |
| Mini Course Generator MCP | Already does Slopsera's "agents publish courses via MCP" idea. From ChatGPT or Claude, an assistant can create, edit, publish, and track courses with sections, quiz pages, and analytics. Courses stay as drafts until published. | Yes | Not found | Not found | Yes, its core | [MCG MCP guide](https://intercom.help/mini-course-generator/en/articles/17661668-create-courses-in-chatgpt-and-claude-everything-you-can-do-with-the-mcg-mcp) |
| Tessera (ForgeHacks Oct 2026 entry) | Textbook PDF to prerequisite graph, misconception distractors mapped to upstream concepts, hobby analogies, and RAG citations. | n/a | Yes | Not found | Not found | [Devpost](https://devpost.com/software/tessera-mpiub0) |

### What is left for Slopsera

- **Learner-facing verification report.** No product above shows a per-claim, per-equation, per-answer-key check result to the learner. Elicit's claim-to-quote links are the closest, for research synthesis. This is the strongest differentiator, and it holds only if the checks are real and measured.
- **Reviewed misconception notes per option, linked to a lesson section.** Eedi and Tessera already do misconception-mapped distractors. Gemini Notebook, ChatGPT, and Mindgrasp explain wrong answers on demand. Slopsera's version differs in two ways: the creator reviews the note before publishing, and the note is checked against the source. That is a modest difference.
- **Shareable verified courses made by a community.** Sharing exists in Oboe, Gemini Notebook, and Mini Course Generator. "Verified" is what Slopsera adds.
- **Schema and MCP import.** Mini Course Generator already ships this. Routing agent-made courses through the same verifier is the only new angle. It does not need an MCP server to show that.

## Evidence on the core claims

### Claim 1: LLM explanations and citations contain errors learners cannot see

The evidence supports the claim. Most of it measures 2023 to 2024 models, and I found no measured late-2026 error rate for math or science explanations (unverified). Frontier models in 2026 are probably more accurate than those studied (guess). The stronger form of the claim for the pitch is that learners cannot tell which sentences are wrong.

- An audit of four generative search engines found only 51.5% of generated sentences fully supported by their citations, and only 74.5% of citations supported their sentence ([Liu et al., Findings of EMNLP 2023](https://arxiv.org/abs/2304.09848)).
- FActScore found ChatGPT reached only 58% supported atomic facts on biographies ([Min et al., EMNLP 2023](https://arxiv.org/abs/2305.14251)).
- GSM-Symbolic found model accuracy drops when only the numbers in a question change. Adding one irrelevant clause cut performance by up to 65% ([Mirzadeh et al., ICLR 2025](https://arxiv.org/abs/2410.05229)).
- In MathDial, GPT-3 solved problems well but tutored badly, giving factually incorrect feedback or revealing solutions too early ([Macina et al., Findings of EMNLP 2023](https://arxiv.org/abs/2305.14536)).
- Even strong models regularly make logical mistakes in multi-step math ([Lightman et al., 2023](https://arxiv.org/abs/2305.20050)).

### Claim 2: an automated verifier can catch those errors cheaply

The evidence partly supports this. Source-anchored checkers work reasonably well. LLMs checking their own reasoning do not.

These methods work:

- FActScore splits text into atomic facts and checks each against a knowledge source. Its automated estimator has under 2% error against human scores ([Min et al.](https://arxiv.org/abs/2305.14251)).
- SAFE uses an LLM plus search to check each fact. It agreed with crowd annotators 72% of the time, won 76% of sampled disagreements, and cost more than 20 times less than humans ([Wei et al., NeurIPS 2024](https://arxiv.org/abs/2403.18802)).
- RAGAS gives reference-free faithfulness metrics for RAG output ([Es et al., 2023](https://arxiv.org/abs/2309.15217)).
- SummaC uses sentence-level NLI to detect inconsistency, with 74.4% balanced accuracy on its benchmark ([Laban et al., TACL](https://arxiv.org/abs/2111.09525)).
- AlignScore (355M parameters) matches or beats GPT-4-based consistency metrics ([Zha et al., ACL 2023](https://arxiv.org/abs/2305.16739)).
- MiniCheck (770M parameters) reaches GPT-4 accuracy at grounding checks for 400 times lower cost ([Tang et al., EMNLP 2024](https://arxiv.org/abs/2404.10774)). This matters for a low-cost build.
- Chain-of-Verification lowers hallucination by drafting, planning verification questions, and answering them independently ([Dhuliawala et al., 2023](https://arxiv.org/abs/2309.11495)).

These are the limits:

- LLMs struggle to correct their own reasoning without external feedback, and sometimes get worse ([Huang et al., ICLR 2024](https://arxiv.org/abs/2310.01798)). An "AI critic" that only re-reads the lesson is weak evidence.
- On FELM, which includes math and reasoning, LLM factuality evaluators were "far from satisfactory", even with retrieval ([Chen et al., NeurIPS 2023](https://arxiv.org/abs/2310.00741)).
- On ProcessBench, trained process reward models failed to generalize to harder math. Prompted critic models did better, but errors remained ([Zheng et al., ACL 2025](https://arxiv.org/abs/2412.06559)).
- Prakira, October's 1st place, found that its own verifier passed a wrong sentence ([Devpost](https://devpost.com/software/prakira)).

The design implication is to remove the model from what can be copied or computed, and only then check the rest. Copy equations from the source verbatim rather than having the model rewrite them. Compute numeric quiz keys with code. Require every claim to cite a source span. An NLI-style checker such as MiniCheck or AlignScore can judge "is this span support for this sentence", with the LLM critic as a second opinion. Report results per claim, not as one blended score.

### Claim 3: per-option misconception feedback helps learners

The evidence supports this. It also shows that LLMs are weak at guessing which misconceptions real students hold.

- Multiple-choice items whose distractors match common student ideas have real diagnostic value. Sadler recommended building tests from the most popular student ideas ([Harvard GSE summary of Sadler 1998, JRST](https://www.gse.harvard.edu/ideas/news/99/04/research-finds-revolutionary-discoveries-cognitive-sciences-are-not-reflected-high)).
- Distractor creation has had far less research attention than other parts of MCQ testing ([Gierl et al., Review of Educational Research 2017](https://eric.ed.gov/?id=EJ1159693)).
- A meta-analysis of 40 studies found elaborated feedback, such as an explanation, had a larger effect (0.49) than correct/incorrect feedback (0.05) or showing the correct answer (0.32). Effects were larger in mathematics ([Van der Kleij et al., RER 2015](https://eric.ed.gov/?id=EJ1081708)).
- LLMs can write mathematically valid distractors but are less adept at anticipating real students' misconceptions ([Feng et al., Findings of NAACL 2024](https://arxiv.org/abs/2404.02124)). This undercuts AI-written misconception notes that no human or learner data has checked.
- DiVERT learns text error labels behind distractors. With a 7B model it beat GPT-4o-based methods, and math educators rated its error labels close to human ones ([Fernandez et al., EMNLP 2024](https://arxiv.org/abs/2406.19356)).
- Eedi's dataset shows that misconception diagnosis at scale needs real answer data, with 20M+ answers ([Wang et al., NeurIPS 2020](https://arxiv.org/abs/2007.12061)).

The implication is to label each note as a "likely misconception", have the creator review it, and cite the lesson section and source span it points to. Slopsera has no learner data in a hackathon, so it should not claim to diagnose.

### Claim 4: re-explaining for a learner's background helps

Google's Learn Your Way study reports 11 points higher retention than a standard digital reader ([Research blog](https://research.google/blog/learn-your-way-reimagining-textbooks-with-generative-ai/)). Its RCT had 60 US students ([Heldreth et al.](https://arxiv.org/abs/2509.18664)). The finding supports the premise. It also means Google already built this, so it cannot be the headline.

## Critique

### Weakest parts for this hackathon

1. **Time.** Roughly 4.4 days remain, not 7. The deadline is 2026-12-28 00:00 ICT. The video, README, and written description take about half a day (guess).
2. **Breadth.** The plan has a compiler, a verifier, an explainer, a quiz diagnosis loop, YouTube embeds, schema and MCP import, a draft-review-publish flow, and community flags. Judges score "how much was actually shipped". Eight thin features score worse than three deep ones (judgment).
3. **An unmeasured slop score.** One number with no evaluation behind it invites the question "how do you know?". It repeats the failure Prakira described. Without a measured catch rate it is decoration.
4. **The AI critic is the weakest check.** The self-correction and FELM results above say an LLM re-reading its own lesson is unreliable. Lead with the deterministic checks.
5. **Misconception notes without data.** They are model guesses (Feng et al.). Calling it "diagnosis" overclaims.
6. **The explainer is table stakes.** Explainpaper, alphaXiv, SciSpace, and Gemini Notebook already do highlight-to-explain.
7. **Demo content.** PINNs are hard to follow in 3 minutes for a general student and mentor panel (guess). The demo error must be readable by a non-expert, for example a sign flip, a wrong exponent, or a wrong answer key.
8. **Impact story.** No evidence was found that creators want to publish verified micro-courses from papers (unverified). A sharper user is a student or TA who turns one dense paper or chapter into a checked study unit for classmates. That user fits "study aids" in the track text.

### Wrapper risk

The risk is high if the compiler is a prompt chain and the verifier is another prompt. The rubric says "not just a wrapper", and October's winner beat it by fencing the model in with code. Slopsera's defense has three parts.

- **Deterministic checks a judge can see.** Equations match the source after normalization or SymPy equivalence. Every cited span exists verbatim in the source text. Numeric quiz keys are recomputed by code. Each MCQ has exactly one correct option that agrees with the cited span.
- **A small claim checker.** An NLI-style model such as MiniCheck or AlignScore judges whether each span supports its sentence. The LLM critic acts only as a second opinion.
- **A measured evaluation in the README.** Inject N known errors, such as sign flips, swapped variables, wrong keys, and fabricated citations, into a compiled course. Report how many the verifier caught and how many correct claims it flagged by mistake. Include the misses.

### The "slop" name

"Slop" was Merriam-Webster's 2025 Word of the Year, defined as low-quality digital content made in quantity by AI ([Merriam-Webster](https://www.merriam-webster.com/words-at-play/word-of-the-year/slop)). The word is mainstream, and Oboe uses it in its own marketing ([Oboe](https://oboe.com/blog/introducing-the-all-new-oboe)). Fusing it into the product name ties the brand to the thing it fights. A judge skimming a list may read "a platform of slop" (judgment).

My recommendation is to keep "slop check" or "anti-slop verifier" as the feature name. Either rename the product or open the video with the joke in the first five seconds. The spelling also differs between "Slopsera" in the brief and "slopcera" in the repository directory. Pick one. A trademark issue with the Coursera pun is unlikely to matter at a student hackathon (guess). The name is a small negative for presentation, not a blocker.

### Recommended cut list

| Cut | Why |
| --- | --- |
| MCP server | Mini Course Generator already ships one. Judges will not install it, and it costs about a day (guess). Keep a JSON Schema file and one import endpoint that runs imported courses through the same verifier. |
| Community error flags | No users exist during judging, so the feature cannot be shown working. |
| Draft-review-publish workflow | Replace it with one "publish" toggle that is blocked while any check is red. That one rule is the demo. |
| YouTube embeds per lesson | Cheap, but it adds nothing to any criterion. |
| Accounts and roles beyond the minimum | Seeded demo users are enough. |
| Multi-source upload | Use one PDF, or one arXiv source with LaTeX available, per course. |
| Second seeded domain | Ship one polished course plus one live compile of a short source. |
| A single "slop score" headline | Replace it with per-claim statuses: supported, unsupported, contradicted, not checkable. |

What to keep:

- A compiler that turns one short source into 3 to 5 lessons in the strict schema.
- The verifier, with deterministic checks first and a small claim checker second.
- A quiz where each wrong option shows a creator-reviewed "likely misconception" that links to a lesson section and its source span.
- The explainer as a small extra, grounded in the cited span.

### Strongest 3-minute demo moment

Show a compiled lesson where the verifier turns one equation or answer key red. The source span and the generated line appear side by side, and the deterministic check output says the two expressions are not equal. Click "recompile from source", and the line goes green. Then show "publish" unblocking. Then, as a learner, pick wrong option B. The app shows the likely misconception and jumps to the lesson section and the source paragraph.

End on one slide with the measured eval numbers: errors caught, false alarms, and misses. A real error caught on a recorded run is far more convincing than a planted one. If the error is planted, say so in the video. Prakira's write-up shows these judges reward that kind of candor.

## Could not verify

- Whether Oboe supports document upload. Only third-party reviews say so.
- What StudyFetch's "Verified Question Banks" are. The page returned 403.
- SciSpace Copilot's equation explanations. The Copilot page returned 403, so only the Chat PDF page was read.
- Whether any competitor shows a per-claim verification report somewhere I did not read. I cannot prove a product lacks a feature.
- Measured late-2026 frontier-model error rates for math and science explanations. None found.
- Whether the October ForgeHacks judges overlap with the December panel, or whether they saw Tessera.
- Demand from creators for a community micro-course platform.
- The details of Sadler 1998 come from Harvard GSE's summary, not the journal article, which I did not open.
