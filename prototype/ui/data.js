// PROTOTYPE mock data. Throwaway. Shared by every variant so only the design differs.
window.SLOP = {
  user: { name: "Nissorn", background: "CS", initials: "N" },

  catalog: [
    {
      slug: "pinns",
      title: "Physics-Informed Neural Networks, from zero",
      summary: "Learn how a neural network can solve a differential equation by putting the physics into the loss.",
      tags: ["Machine learning", "PDEs", "Scientific computing"],
      background: "CS",
      lessons: 8,
      minutes: 95,
      source: "Raissi, Perdikaris & Karniadakis (2019)",
      creator: "Mali K.",
      counts: { supported: 41, unsupported: 2, contradicted: 0, unverified: 3 },
      progress: 0.375,
      hue: "blue",
    },
    {
      slug: "black-scholes",
      title: "Black–Scholes for engineers",
      summary: "Price an option by building the model step by step: random walks, Itô's lemma, then the PDE.",
      tags: ["Quant finance", "Stochastic calculus"],
      background: "CS",
      lessons: 7,
      minutes: 80,
      source: "Black & Scholes (1973), Hull ch. 15",
      creator: "Pim T.",
      counts: { supported: 37, unsupported: 1, contradicted: 0, unverified: 4 },
      progress: 0,
      hue: "violet",
    },
    {
      slug: "quantum-circuits",
      title: "Quantum circuits without the mysticism",
      summary: "Qubits as vectors, gates as matrices, measurement as probability. Linear algebra is all you need.",
      tags: ["Quantum computing", "Linear algebra"],
      background: "CS",
      lessons: 6,
      minutes: 70,
      source: "Nielsen & Chuang ch. 1–4",
      creator: "Arm S.",
      counts: { supported: 29, unsupported: 4, contradicted: 1, unverified: 2 },
      progress: 0,
      hue: "pink",
    },
    {
      slug: "diffusion",
      title: "Diffusion models: the math under the pictures",
      summary: "Forward noising, the reverse process, and why the loss is just predicting noise.",
      tags: ["Machine learning", "Probability"],
      background: "Physics",
      lessons: 9,
      minutes: 110,
      source: "Ho, Jain & Abbeel (2020)",
      creator: "Nok P.",
      counts: { supported: 52, unsupported: 3, contradicted: 0, unverified: 6 },
      progress: 0,
      hue: "amber",
    },
  ],

  course: {
    slug: "pinns",
    title: "Physics-Informed Neural Networks, from zero",
    pace: { label: "3 lessons / week", status: "On track", finish: "Jan 9" },
    outline: [
      { n: 1, title: "Why solve PDEs with neural networks?", done: true },
      { n: 2, title: "Automatic differentiation, the key trick", done: true },
      { n: 3, title: "The physics-informed loss", done: false, current: true },
      { n: 4, title: "Boundary and initial conditions", done: false },
      { n: 5, title: "Training: collocation points and optimizers", done: false },
      { n: 6, title: "Case study: Burgers' equation", done: false },
      { n: 7, title: "Inverse problems: learning the parameters", done: false },
      { n: 8, title: "Limits and failure modes", done: false },
    ],
  },

  // Lesson 3. Each block has a slop check status per sentence.
  lesson: {
    n: 3,
    title: "The physics-informed loss",
    minutes: 12,
    prereqs: ["Automatic differentiation, the key trick"],
    youtube: true,
    blocks: [
      {
        id: "b1",
        kind: "prose",
        sentences: [
          { t: "A physics-informed neural network (PINN) is an ordinary neural network $u_\\theta(t, x)$ trained so that its output obeys a known differential equation.", s: "supported", cite: "p2" },
          { t: "Instead of only fitting data points, we add a term to the loss that measures how badly the network breaks the physics.", s: "supported", cite: "p3" },
        ],
      },
      {
        id: "b2",
        kind: "prose",
        sentences: [
          { t: "For Burgers' equation, the residual of the network is:", s: "supported", cite: "p4" },
        ],
      },
      {
        id: "b3",
        kind: "equation",
        latex: "f(t,x) = \\frac{\\partial u_\\theta}{\\partial t} + u_\\theta \\frac{\\partial u_\\theta}{\\partial x} - \\frac{0.01}{\\pi}\\,\\frac{\\partial^2 u_\\theta}{\\partial x^2}",
        s: "verbatim",
        cite: "p4",
      },
      {
        id: "b4",
        kind: "prose",
        sentences: [
          { t: "If the network solved the equation perfectly, $f$ would be zero everywhere.", s: "supported", cite: "p4" },
          { t: "Automatic differentiation computes every derivative in $f$ exactly, with no finite-difference grid.", s: "supported", cite: "p3" },
          { t: "In practice this makes PINNs faster than classical solvers on every problem.", s: "unsupported", cite: null, reason: "No cited passage compares speed against classical solvers." },
        ],
      },
      {
        id: "b5",
        kind: "equation",
        latex: "\\mathcal{L}(\\theta) = \\underbrace{\\frac{1}{N_u}\\sum_{i=1}^{N_u} \\lvert u_\\theta(t_u^i, x_u^i) - u^i \\rvert^2}_{\\text{fit the data}} + \\underbrace{\\frac{1}{N_f}\\sum_{i=1}^{N_f} \\lvert f(t_f^i, x_f^i) \\rvert^2}_{\\text{obey the physics}}",
        s: "verbatim",
        cite: "p4",
      },
      {
        id: "b6",
        kind: "code",
        lang: "python",
        code: "def residual(model, t, x):\n    u = model(t, x)\n    u_t = grad(u, t)\n    u_x = grad(u, x)\n    u_xx = grad(u_x, x)\n    return u_t + u * u_x - (0.01 / pi) * u_xx",
      },
    ],
  },

  chunks: {
    p2: { page: 2, text: "We introduce physics-informed neural networks – neural networks that are trained to solve supervised learning tasks while respecting any given laws of physics described by general nonlinear partial differential equations." },
    p3: { page: 3, text: "We employ automatic differentiation to differentiate neural networks with respect to their input coordinates and model parameters... This results in a physics-informed neural network f(t, x)." },
    p4: { page: 4, text: "Let us define f(t,x) to be given by f := u_t + u u_x − (0.01/π) u_xx, and proceed by approximating u(t,x) by a deep neural network. The shared parameters can be learned by minimizing the mean squared error loss MSE = MSE_u + MSE_f." },
  },

  quiz: {
    q: "What does the second term of the loss, the mean of $|f|^2$ over collocation points, measure?",
    options: [
      { id: "A", text: "How far the network's output is from the measured data", mis: "This mixes up the two terms. Fitting the data is the first term. The second term never looks at measured values." },
      { id: "B", text: "How badly the network breaks the differential equation", mis: null },
      { id: "C", text: "The size of the network's weights, like L2 regularization", mis: "Weight decay penalizes $\\theta$ directly. Here the penalty is on the equation's residual $f$, which depends on the network's derivatives." },
      { id: "D", text: "The error of a finite-difference approximation of the derivatives", mis: "PINNs use automatic differentiation, so there is no finite-difference grid and no discretization error in $f$." },
    ],
    correct: "B",
    explanation: "The physics term pushes $f$ toward zero at the collocation points, which means the network obeys Burgers' equation there.",
    linkBlock: "b5",
  },

  explain: {
    span: "\\frac{\\partial u_\\theta}{\\partial t}",
    label: "∂u/∂t",
    background: "CS",
    text: "Think of $u_\\theta$ as a function in your code that takes `(t, x)` and returns a number. $\\frac{\\partial u_\\theta}{\\partial t}$ asks: if I nudge `t` a tiny bit and keep `x` fixed, how fast does the output change? Autograd answers this exactly by running the chain rule backwards through the network, the same machinery that computes gradients for training.",
    cite: "p3",
  },

  report: {
    lesson: "Lesson 3 · The physics-informed loss",
    gates: [
      { name: "Schema", ok: true },
      { name: "Citations resolve", ok: true },
      { name: "LaTeX renders", ok: true },
      { name: "Quiz keys", ok: true },
    ],
    counts: { supported: 6, unsupported: 1, contradicted: 1, unverified: 0, quizDisagree: 0 },
    flagged: [
      {
        kind: "equation",
        status: "contradicted",
        text: "f = u_t + u\\,u_x + \\tfrac{0.01}{\\pi}\\,u_{xx}",
        note: "Sign of the diffusion term is flipped. The source has a minus.",
        chunk: "p4",
        planted: true,
      },
      {
        kind: "claim",
        status: "unsupported",
        text: "In practice this makes PINNs faster than classical solvers on every problem.",
        note: "No cited passage compares speed against classical solvers.",
        chunk: null,
      },
    ],
  },
};
