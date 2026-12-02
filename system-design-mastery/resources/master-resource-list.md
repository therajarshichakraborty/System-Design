# Master Resource List

Everything worth your time, grouped and annotated. Weekly files link to specific chapters and posts; this is the full shelf. Priority marks: **(must)** read during the program, (good) high value, (ref) reference when needed.

## 1. Books

### LLD and code design
| Book | Why | Priority |
|---|---|---|
| Head First Design Patterns, Freeman and Robson | Friendliest intro to GoF patterns | must |
| Design Patterns (GoF), Gamma, Helm, Johnson, Vlissides | The original catalogue | ref |
| Refactoring (2nd ed), Martin Fowler | Smells and refactorings, JS examples | must |
| Clean Architecture, Robert C. Martin | Dependency rule, components | good |
| A Philosophy of Software Design, John Ousterhout | Deep modules, complexity, counterweight to over abstraction | must |
| Effective TypeScript, Dan Vanderkam | Using the type system well | must |
| Node.js Design Patterns, Casciaro and Mammino | JS native patterns, streams, async | must |
| Learning Domain-Driven Design, Vlad Khononov | Modern DDD, strategic and tactical | good |
| Domain-Driven Design Distilled, Vaughn Vernon | Short DDD overview | good |
| Working Effectively with Legacy Code, Michael Feathers | Characterization tests, seams | good |
| Test Driven Development: By Example, Kent Beck | TDD from the source | good |
| SQL Antipatterns, Bill Karwin | Schema and query mistakes | must |
| Refactoring to Patterns, Joshua Kerievsky | Patterns as refactoring destinations | ref |

### HLD and distributed systems
| Book | Why | Priority |
|---|---|---|
| Designing Data-Intensive Applications, Martin Kleppmann (https://dataintensive.net) | The single most important book in this program | must |
| System Design Interview Vol 1 and Vol 2, Alex Xu (and Sahn Lam) | Interview oriented case studies | must |
| Understanding Distributed Systems, Roberto Vitillo (https://understandingdistributed.systems) | Concise, practical | must |
| Database Internals, Alex Petrov | Storage engines and distributed DB internals | good |
| Release It!, Michael Nygard | Stability patterns from production | good |
| Site Reliability Engineering (Google, free online: https://sre.google/books/) | SLOs, monitoring, incidents | good |
| Building Microservices (2nd ed), Sam Newman | Service design and migration | good |
| Software Architecture: The Hard Parts, Ford, Richards, Sadalage, Dehghani | Distributed trade-offs | good |
| Fundamentals of Software Architecture, Richards and Ford | Architecture styles survey | ref |
| Microservices Patterns, Chris Richardson | Sagas, CQRS, outbox in depth | ref |
| Kafka: The Definitive Guide | Kafka operations and semantics | ref |
| High Performance Browser Networking, Ilya Grigorik (free: https://hpbn.co) | Networking for web engineers | good |
| Observability Engineering, Majors, Fong-Jones, Miranda | Modern observability | ref |
| The Art of PostgreSQL, Dimitri Fontaine | SQL as a programming language | ref |
| Trustworthy Online Controlled Experiments, Kohavi, Tang, Xu | A/B testing done right | ref |

### AI and ML systems
| Book | Why | Priority |
|---|---|---|
| AI Engineering, Chip Huyen | Building applications on foundation models | must |
| Designing Machine Learning Systems, Chip Huyen | ML system design end to end | must |
| Machine Learning System Design Interview, Ali Aminian and Alex Xu | Interview case studies | good |
| Build a Large Language Model (From Scratch), Sebastian Raschka | Understand LLM internals | good |

## 2. Free courses and lecture series

| Resource | Link | Priority |
|---|---|---|
| MIT 6.5840 Distributed Systems (labs: MapReduce, Raft, KV) | https://pdos.csail.mit.edu/6.5840/ | good |
| Martin Kleppmann, Distributed Systems lectures (Cambridge) | https://www.youtube.com/playlist?list=PLeKd45zvjcDFUEv_ohr_HdUFe97RItdiB | must |
| Kleppmann lecture notes (PDF) | https://www.cl.cam.ac.uk/teaching/2122/ConcDisSys/dist-sys-notes.pdf | must |
| CMU 15-445 Intro to Database Systems | https://15445.courses.cs.cmu.edu | good |
| Stanford CS329S ML Systems Design | https://stanford-cs329s.github.io | good |
| Hello Interview system design learning path | https://www.hellointerview.com/learn/system-design/in-a-hurry/introduction | must |
| Confluent developer courses (Kafka) | https://developer.confluent.io/courses/ | ref |
| Karpathy, Neural Networks: Zero to Hero | https://karpathy.ai/zero-to-hero.html | good |

## 3. GitHub repositories

| Repo | Use |
|---|---|
| https://github.com/donnemartin/system-design-primer | Classic HLD primer |
| https://github.com/ByteByteGoHq/system-design-101 | Visual explanations |
| https://github.com/ashishps1/awesome-system-design-resources | Curated HLD links |
| https://github.com/ashishps1/awesome-low-level-design | LLD problems and solutions |
| https://github.com/binhnguyennus/awesome-scalability | Scalability case studies from companies |
| https://github.com/papers-we-love/papers-we-love | Paper collection |
| https://github.com/goldbergyoni/nodebestpractices | Node practices |
| https://github.com/type-challenges/type-challenges | TS type system practice |
| https://github.com/emilybache/GildedRose-Refactoring-Kata | Refactoring kata |
| https://github.com/ept/hermitage | Isolation level tests |
| https://github.com/sirupsen/napkin-math | Estimation numbers |
| https://github.com/pgvector/pgvector | Vectors in Postgres |
| https://github.com/vllm-project/vllm | LLM serving |
| https://github.com/twitter/the-algorithm | Real recommender system code |

## 4. Engineering blogs (read one post per week forever)

| Blog | Known for |
|---|---|
| AWS Builders' Library: https://aws.amazon.com/builders-library/ | Reliability at Amazon scale (must) |
| ByteByteGo: https://blog.bytebytego.com | Visual system design explainers |
| Martin Fowler: https://martinfowler.com | Architecture, patterns, refactoring |
| Netflix Tech Blog: https://netflixtechblog.com | Streaming, resilience, data |
| Uber Engineering: https://www.uber.com/blog/engineering/ | Geo, dispatch, data platforms |
| Discord Engineering: https://discord.com/blog | Realtime, storage at scale |
| Cloudflare Blog: https://blog.cloudflare.com | Networking, edge, incidents |
| Stripe Blog: https://stripe.com/blog/engineering | APIs, payments, reliability |
| Slack Engineering: https://slack.engineering | Realtime messaging, infra |
| Dropbox Tech: https://dropbox.tech | Storage, sync |
| Shopify Engineering: https://shopify.engineering | Modular monolith, scale events |
| Figma Blog (engineering): https://www.figma.com/blog/ | Multiplayer, databases |
| Notion Blog (engineering posts) | Sharding Postgres |
| LinkedIn Engineering: https://engineering.linkedin.com/blog | Kafka origins, data |
| Meta Engineering: https://engineering.fb.com | TAO, caching, infra |
| Google Research publications: https://research.google/pubs/ | Papers |
| High Scalability: https://highscalability.com | Architecture case studies archive |
| Brandur Leach: https://brandur.org | Postgres, APIs, idempotency |
| Jepsen: https://jepsen.io/analyses | Databases under partitions |
| Murat Demirbas, Metadata: https://muratbuffalo.blogspot.com | Distributed systems paper reviews |
| Swiggy Bytes: https://bytes.swiggy.com | Indian scale food delivery systems |
| Razorpay Engineering: https://engineering.razorpay.com | Indian payments infra |
| Zerodha Tech: https://zerodha.tech | Lean high scale trading systems |
| Chip Huyen: https://huyenchip.com/blog/ | AI and ML systems |
| Eugene Yan: https://eugeneyan.com | RecSys, LLM patterns, evals |
| Simon Willison: https://simonwillison.net | LLM tooling and security |
| Hamel Husain: https://hamel.dev | LLM evals |
| Lilian Weng: https://lilianweng.github.io | ML and agents deep dives |

## 5. YouTube channels

| Channel | Focus |
|---|---|
| Hussein Nasser: https://www.youtube.com/@hnasr | Backend engineering, protocols, databases |
| ByteByteGo: https://www.youtube.com/@ByteByteGo | Short visual system design |
| Gaurav Sen: https://www.youtube.com/@gkcs | HLD concepts and interviews |
| Jordan has no life: https://www.youtube.com/@jordanhasnolife5163 | Deep HLD interview prep |
| Concept && Coding: https://www.youtube.com/@ConceptandCoding | LLD and HLD for Indian interviews |
| Christopher Okhravi: https://www.youtube.com/@ChristopherOkhravi | Design patterns explained |
| AI Engineer: https://www.youtube.com/@aiDotEngineer | Production AI engineering talks |
| Andrej Karpathy: https://www.youtube.com/@AndrejKarpathy | LLM fundamentals |

## 6. Tools you will use

| Tool | Link |
|---|---|
| Excalidraw | https://excalidraw.com |
| Mermaid | https://mermaid.js.org |
| dbdiagram.io | https://dbdiagram.io |
| explain.dalibo.com (plan visualizer) | https://explain.dalibo.com |
| k6 | https://grafana.com/docs/k6/latest/ |
| Testcontainers for Node | https://node.testcontainers.org |
| Toxiproxy | https://github.com/Shopify/toxiproxy |
| OpenTelemetry JS | https://opentelemetry.io/docs/languages/js/ |
| Langfuse | https://langfuse.com/docs |
| Redpanda | https://docs.redpanda.com |
| BullMQ | https://docs.bullmq.io |
| Inngest | https://www.inngest.com/docs |
| Drizzle ORM | https://orm.drizzle.team |
| Hono | https://hono.dev |
| Bun | https://bun.sh/docs |
| Vercel AI SDK | https://ai-sdk.dev/docs |
| OpenRouter | https://openrouter.ai/docs |

## 7. Interview practice platforms

- Hello Interview problem breakdowns: https://www.hellointerview.com/learn/system-design/problem-breakdowns/overview
- Pramp or peer mock platforms (free peer mocks)
- CodeCrafters (build Redis, Kafka, Git, SQLite): https://codecrafters.io
- LeetCode design problems (LRU, LFU, rate limiter style questions)
