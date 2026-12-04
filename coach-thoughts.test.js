const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const script = fs.readFileSync(`${__dirname}/coach-thoughts.js`, "utf8");
const storyContentScript = fs.readFileSync(`${__dirname}/story-content.js`, "utf8");
const page = fs.readFileSync(`${__dirname}/index.html`, "utf8");
const styles = fs.readFileSync(`${__dirname}/styles.css`, "utf8");
const storagePolicies = fs.readFileSync(`${__dirname}/supabase-setup.sql`, "utf8");

test("places article and spreadsheet uploads below the published article archive", () => {
  assert.ok(page.indexOf('class="thoughts-library"') < page.indexOf('id="thoughts-uploader"'));
  assert.ok(page.indexOf('id="thoughts-list"') < page.indexOf('id="thoughts-status"'));
  assert.match(page, /id="epl-workbooks"/);
  assert.match(page, /styles\.css\?v=20261202-1/);
  assert.match(page, /accept="\.xlsx,\.xls,\.xlsm"/);
  assert.match(page, /story-content\.js\?v=20261204-3/);
  assert.match(page, /coach-thoughts\.js\?v=20261202-1/);
  assert.match(page, /id="thoughts-story-sport"/);
  assert.match(page, /id="thoughts-story-placement"/);
  assert.match(page, /id="fantasy-updates-list"/);
});

test("preserves table structure and safe cell spans in stories", () => {
  const createElement = (tagName) => ({
    tagName, style: {}, children: [], attributes: {},
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this.attributes[name] = value; },
  });
  const context = {
    window: {},
    document: { createElement, createTextNode: (textContent) => ({ nodeType: 3, textContent }) },
    URL,
  };
  vm.runInNewContext(storyContentScript, context);
  const node = (tagName, attributes = {}, childNodes = []) => ({
    nodeType: 1, tagName, childNodes,
    getAttribute: (name) => attributes[name] || null,
  });
  const source = { childNodes: [node("TABLE", {}, [
    node("TBODY", {}, [
      node("TR", {}, [
        node("TH", { colspan: "2", scope: "col", onclick: "alert(1)" }, [
          { nodeType: 3, textContent: "Utah's opponent" },
        ]),
        node("TD", { rowspan: "999", colspan: "javascript:alert(1)" }),
      ]),
    ]),
  ])] };
  const target = createElement("div");
  context.window.COACH_THOUGHTS_STORIES.appendSafeStoryNodes(
    source, target, "https://example.supabase.co", "coach-thoughts",
  );
  const table = target.children[0];
  const row = table.children[0].children[0];
  assert.equal(table.tagName, "table");
  assert.equal(row.tagName, "tr");
  assert.equal(row.children[0].tagName, "th");
  assert.deepEqual(row.children[0].attributes, { colspan: "2", scope: "col" });
  assert.equal(row.children[0].children[0].textContent, "Utah's opponent");
  assert.deepEqual(row.children[1].attributes, {});
});

test("preserves safe pasted font sizes when rendering and editing stories", () => {
  const createElement = (tagName) => ({
    tagName,
    style: {},
    children: [],
    append(...children) { this.children.push(...children); },
  });
  const context = {
    window: {},
    document: {
      createElement,
      createTextNode: (textContent) => ({ nodeType: 3, textContent }),
    },
    URL,
  };
  vm.runInNewContext(storyContentScript, context);
  const text = (value) => ({ nodeType: 3, textContent: value });
  const source = { childNodes: [
    { nodeType: 1, tagName: "P", style: { fontSize: "5pt" }, childNodes: [
      { nodeType: 1, tagName: "SPAN", style: { fontSize: "5pt" }, childNodes: [text("Is this worth a Red Card? - Threads")] },
    ] },
    { nodeType: 1, tagName: "SPAN", style: { fontSize: "9999px" }, childNodes: [text("Body")] },
    { nodeType: 1, tagName: "SPAN", style: { fontSize: "url(https://example.com)" }, childNodes: [text("Unsafe")] },
  ] };
  const target = createElement("div");
  context.window.COACH_THOUGHTS_STORIES.appendSafeStoryNodes(
    source, target, "https://example.supabase.co", "coach-thoughts",
  );
  assert.equal(target.children[0].style.fontSize, "5pt");
  assert.equal(target.children[0].children[0].style.fontSize, "5pt");
  assert.equal(target.children[0].children[0].children[0].textContent, "Is this worth a Red Card? - Threads");
  assert.equal(target.children[1].style.fontSize, undefined);
  assert.equal(target.children[2].style.fontSize, undefined);
});

test("attaches supported EPL captions to their preceding pictures without moving story text", () => {
  const texts = [
    "Is this worth a Red Card? - Threads",
    "Arsenal defender Viktor Gyorkes making a match-saving right-handed save.",
    "Tito Santana would be proud of this Gabriel forearm",
    "The great Thierry Henry scoring for The Invincibles - Getty Images",
  ];
  const figures = texts.map(() => ({
    children: [],
    contains: () => false,
    querySelector: () => null,
    append(child) { this.children.push(child); },
  }));
  const captions = texts.map((text) => {
    const captionLink = { textContent: text };
    const caption = {
      tagName: "P",
      textContent: captionLink.textContent,
      children: [captionLink],
      get firstChild() { return this.children[0]; },
      querySelector: () => null,
      remove() { this.removed = true; },
    };
    return { caption, captionLink };
  });
  const images = figures.map((figure, index) => ({
    compareDocumentPosition(caption) {
      return captions.findIndex((entry) => entry.caption === caption) >= index ? 4 : 0;
    },
    closest: (selector) => selector === "figure" ? figure : null,
  }));
  const body = {
    querySelectorAll: (selector) => selector === "img" ? images : captions.map(({ caption }) => caption),
  };
  const context = {
    window: {},
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    document: {
      createElement: (tagName) => ({
        tagName,
        children: [],
        append(child) {
          this.children.push(child);
          const caption = captions.find(({ caption }) => caption.children.includes(child))?.caption;
          if (caption) caption.children.shift();
        },
      }),
    },
  };
  vm.runInNewContext(storyContentScript, context);
  context.window.COACH_THOUGHTS_STORIES.attachFantasyCaptions(body);
  captions.forEach(({ caption, captionLink }, index) => {
    assert.equal(caption.removed, true);
    assert.equal(figures[index].children[0].tagName, "figcaption");
    assert.equal(figures[index].children[0].children[0], captionLink);
  });
});

test("adds the matching EPL line to an existing picture caption", () => {
  const existingCaption = {
    children: [{ textContent: "Image credit" }],
    get textContent() { return this.children.map((child) => child.textContent || "").join(""); },
    contains: () => false,
    append(child) {
      this.children.push(child);
      if (caption.children.includes(child)) caption.children.shift();
    },
    classList: { add() {} },
  };
  const figure = { querySelector: () => existingCaption };
  const image = {
    compareDocumentPosition: () => 4,
    closest: () => figure,
  };
  const text = { textContent: "The great Thierry Henry scoring for The Invincibles - Getty Images" };
  const caption = {
    tagName: "P",
    textContent: text.textContent,
    children: [text],
    get firstChild() { return this.children[0]; },
    querySelector: () => null,
    remove() { this.removed = true; },
  };
  const body = { querySelectorAll: (selector) => selector === "img" ? [image] : [caption] };
  const context = {
    window: {},
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    document: {
      createElement: (tagName) => ({ tagName }),
    },
  };
  vm.runInNewContext(storyContentScript, context);
  context.window.COACH_THOUGHTS_STORIES.attachFantasyCaptions(body);
  assert.equal(caption.removed, true);
  assert.deepEqual(existingCaption.children.map((child) => child.tagName || child.textContent), [
    "Image credit",
    "br",
    text.textContent,
  ]);
});

test("extracts a caption embedded beside its image in article text", () => {
  const phrase = "The great Thierry Henry scoring for The Invincibles - Getty Images";
  const inlineText = { nodeType: 3, textContent: `Before the match. ${phrase} Arsenal's only real break was poor officiating.` };
  const paragraph = {
    nodeType: 1,
    childNodes: [],
    get textContent() { return this.childNodes.map((child) => child.textContent || "").join(""); },
    querySelector: (selector) => selector === "img" ? image : null,
    before(figure) { this.figure = figure; },
    remove() { this.removed = true; },
  };
  const image = {
    nodeType: 1,
    childNodes: [],
    textContent: "",
    compareDocumentPosition: (node) => node === inlineText ? 4 : 0,
    closest: (selector) => selector === "p" ? paragraph : null,
  };
  paragraph.childNodes = [image, inlineText];
  const body = {
    querySelectorAll: (selector) => selector === "img" ? [image] : [paragraph],
  };
  const context = {
    window: {},
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    document: {
      createElement: (tagName) => ({
        tagName,
        children: [],
        append(child) { this.children.push(child); },
      }),
      createRange: () => {
        let start;
        let end;
        return {
          setStart(node, offset) { start = { node, offset }; },
          setEnd(node, offset) { end = { node, offset }; },
          extractContents() {
            const selected = start.node.textContent.slice(start.offset, end.offset);
            start.node.textContent =
              start.node.textContent.slice(0, start.offset) + start.node.textContent.slice(end.offset);
            return { nodeType: 11, textContent: selected };
          },
        };
      },
    },
  };
  vm.runInNewContext(storyContentScript, context);
  context.window.COACH_THOUGHTS_STORIES.attachFantasyCaptions(body);
  const figure = paragraph.figure;
  assert.equal(figure.children[0], image);
  assert.equal(figure.children[1].tagName, "figcaption");
  assert.equal(figure.children[1].children[0].textContent, phrase);
  assert.equal(inlineText.textContent, "Before the match.  Arsenal's only real break was poor officiating.");
});

test("attaches the Manfred caption below its preceding image in Coach's Thoughts", () => {
  const pictureParagraph = {
    textContent: "",
    before(figure) { this.figure = figure; },
    querySelector: () => null,
    remove() { this.removed = true; },
  };
  const image = {
    compareDocumentPosition: () => 4,
    closest: (selector) => selector === "p" ? pictureParagraph : null,
  };
  const text = { textContent: "MLB Commissioner Rob Manfred delivering the expected but still depressing news." };
  const caption = {
    tagName: "P",
    textContent: text.textContent,
    children: [text],
    get firstChild() { return this.children[0]; },
    querySelector: () => null,
    remove() { this.removed = true; },
  };
  const body = { querySelectorAll: (selector) => selector === "img" ? [image] : [caption] };
  const context = {
    window: {},
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    document: {
      createElement: (tagName) => ({
        tagName,
        children: [],
        append(child) {
          this.children.push(child);
          if (caption.children.includes(child)) caption.children.shift();
        },
      }),
    },
  };
  vm.runInNewContext(storyContentScript, context);
  context.window.COACH_THOUGHTS_STORIES.attachManfredCaption(body);
  assert.equal(pictureParagraph.removed, true);
  assert.equal(caption.removed, true);
  assert.equal(pictureParagraph.figure.children[0], image);
  assert.equal(pictureParagraph.figure.children[1].tagName, "figcaption");
  assert.equal(pictureParagraph.figure.children[1].className, "manfred-caption");
  assert.equal(pictureParagraph.figure.children[1].children[0], text);
  assert.match(script, /else\s*\{\s*attachManfredCaption\(storyBody\);/);
  assert.match(styles, /\.thoughts-library \.shared-story-body \.manfred-caption \*\s*\{[^}]*font-size:\s*0\.6rem !important;/);
});

test("styles an existing Manfred figcaption without moving its content", () => {
  const classes = [];
  const caption = {
    tagName: "FIGCAPTION",
    textContent: "MLB Commissioner Rob Manfred delivering the expected but still depressing news.",
    classList: { add: (value) => classes.push(value) },
    querySelector: () => null,
  };
  const figure = { querySelector: () => caption };
  const image = {
    compareDocumentPosition: () => 4,
    closest: () => figure,
  };
  const body = { querySelectorAll: (selector) => selector === "img" ? [image] : [caption] };
  const context = { window: {}, Node: { DOCUMENT_POSITION_FOLLOWING: 4 } };
  vm.runInNewContext(storyContentScript, context);
  context.window.COACH_THOUGHTS_STORIES.attachManfredCaption(body);
  assert.deepEqual(classes, ["manfred-caption"]);
});

test("orders EPL Fantasy, its link, spreadsheets, and articles in section 04", () => {
  const sectionStart = page.indexOf('<span class="card-number">04</span>');
  const sectionEnd = page.indexOf('<span class="card-number">05</span>', sectionStart);
  const section = page.slice(sectionStart, sectionEnd);

  assert.ok(section.indexOf("<h3>EPL Fantasy</h3>") < section.indexOf("https://fantasy.premierleague.com/en/"));
  assert.ok(section.indexOf("https://fantasy.premierleague.com/en/") < section.indexOf("The GFFL Spreadsheet"));
  assert.ok(section.indexOf("The GFFL Spreadsheet") < section.indexOf('id="epl-workbooks"'));
  assert.ok(section.indexOf('id="epl-workbooks"') < section.indexOf('id="fantasy-updates-list"'));
  assert.match(section, /Fantasy articles<\/p>\s*<\/div>\s*<ul id="fantasy-updates-list"/);
  assert.match(styles, /\.fantasy-updates-list\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;/);
  const thirdSection = page.slice(page.indexOf('<span class="card-number">03</span>'), sectionStart);
  assert.ok(!thirdSection.includes("The GFFL"));
  assert.ok(!thirdSection.includes("epl-workbooks"));
});

test("uses a shared font size for the three column headings", () => {
  const sizes = [
    styles.match(/\.section-heading h2\s*\{[^}]*font-size:\s*([^;]+);/)[1],
    styles.match(/\.thoughts-heading h2\s*\{[^}]*font-size:\s*([^;]+);/)[1],
    styles.match(/\.news-heading h2\s*\{[^}]*font-size:\s*([^;]+);/)[1],
  ];
  assert.deepEqual(sizes, [sizes[0], sizes[0], sizes[0]]);
  assert.equal((styles.match(/\.news-heading h2/g) || []).length, 1);
});

test("styles the spreadsheet uploader consistently with the article editor", () => {
  assert.match(styles, /\.thoughts-uploader form\s*\{[^}]*display:\s*grid;/);
  assert.match(styles, /\.thoughts-uploader input,/);
});

test("uses smaller text for published article bodies and supports pictures", () => {
  assert.match(styles, /\.hero-inner\.newspaper-reading \.thoughts-library \.shared-story-body\s*\{[^}]*font-size:\s*10pt;/);
  assert.match(styles, /\.fantasy-updates-list \.shared-story-body\s*\{[^}]*font-size:\s*11pt;/);
  assert.match(styles, /\.fantasy-updates-list \.shared-story-body \*\s*\{[^}]*font-size:\s*11pt !important;/);
  assert.match(styles, /\.fantasy-updates-list \.shared-story-body figcaption\s*,\s*\.fantasy-updates-list \.shared-story-body figcaption \*\s*\{[^}]*font-size:\s*0\.6rem !important;/);
  assert.match(styles, /\.fantasy-updates-list \.shared-story-body\s*\{[^}]*-webkit-text-size-adjust:\s*100%;/);
  assert.match(styles, /\.shared-story-body\s*\{[^}]*text-align:\s*justify;/);
  assert.doesNotMatch(styles, /\.shared-story-article\s*\{[^}]*text-align:\s*center;/);
  assert.match(styles, /\.shared-story-body p\s*\{[^}]*white-space:\s*normal;[^}]*text-align:\s*justify;[^}]*text-align-last:\s*start;[^}]*hyphens:\s*auto;/);
  assert.match(page, /id="thoughts-story-add-image"[^>]*>Add picture<\/button>/);
});

test("styles published columns as weathered gray newsprint with frayed edges", () => {
  assert.match(styles, /\.shared-story-article\s*\{[^}]*color:\s*#3d3c39;[^}]*background:[^}]*#d8d7d0[^}]*clip-path:\s*polygon\(/);
  assert.match(styles, /\.shared-story-article \.shared-story-body blockquote\s*\{[^}]*border-left-color:\s*#77766f;/);
});

test("uses a weathered gray newsprint palette and fine torn edges across the site", () => {
  assert.match(styles, /--paper:\s*#d0cfc8;/);
  assert.match(styles, /--paper-dark:\s*#b8b7b0;/);
  assert.match(styles, /body\s*\{[^}]*#686864;/);
  assert.match(styles, /\.site-header,\s*main,\s*\.site-footer\s*\{[^}]*clip-path:\s*polygon\([\s\S]*?calc\(100% - 2px\)/);
  assert.match(styles, /\.site-header,\s*main,\s*\.site-footer\s*\{[^}]*radial-gradient\(ellipse at 7% 24%, rgb\(105 81 47 \/ 9%\)/);
  const outerEdge = styles.match(/\.site-header,\s*main,\s*\.site-footer\s*\{[^}]*clip-path:\s*polygon\(([\s\S]*?)\);/)[1];
  assert.ok(outerEdge.split(",").length >= 90);
  assert.match(page, /theme-color" content="#d0cfc8"/);
});

test("keeps shared storage public while limiting authorized updates and deletions", () => {
  assert.match(storagePolicies, /'coach-thoughts'\s*,\s*'coach-thoughts'\s*,\s*true\s*,\s*20971520/i);
  assert.match(storagePolicies, /for select\s+to anon, authenticated/i);
  assert.match(storagePolicies, /for insert\s+to authenticated/i);
  assert.match(storagePolicies, /for update\s+to authenticated\s+using\s*\(bucket_id = 'coach-thoughts' and name like 'story-%'\)/i);
  assert.match(storagePolicies, /for delete\s+to authenticated\s+using\s*\(bucket_id = 'coach-thoughts' and name like 'story-weekly-paycheck\/%'\)/i);
});

function setup(hash = "", sharedFiles = [], downloadText = null, storyNodes = []) {
  const elements = {};
  for (const id of [
    "status", "login", "reset-request", "reset", "uploader", "upload", "file",
    "spreadsheet", "spreadsheet-file", "spreadsheet-status", "epl-workbooks",
    "story", "story-title", "story-editor", "story-add-image", "story-image",
    "story-sport", "story-placement", "story-again", "story-status",
    "signout", "list",
    "fantasy-updates-list",
  ]) {
    elements[id] = {
      hidden: true,
      disabled: false,
      value: "",
      dataset: {},
      innerHTML: "",
      textContent: "",
      files: [],
      listeners: {},
      addEventListener(event, callback) { this.listeners[event] = callback; },
      querySelectorAll() { return []; },
      querySelector(selector) {
        if (selector.includes("email")) return emailInput;
        if (selector === 'details[open]') {
          return this.children.flatMap((item) => item.children)
            .find((child) => child.tagName === "details" && child.open) || null;
        }
        return this.button;
      },
      button: { disabled: false },
      children: [],
      replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); },
      contains() { return false; },
      focus() { this.focused = true; },
      scrollIntoView() { this.scrolledIntoView = true; },
      reset() { this.wasReset = true; },
    };
  }
  elements.file.files = [];
  elements["story-editor"].querySelector = () => null;
  const heroInner = { classList: { add() {}, remove() {} } };
  const emailInput = { value: "coach@example.com", reportValidity: () => true };
  const calls = {};
  const podcastEvents = [];
  const uploadedStories = new Map();
  let readOverride = null;
  let onAuthStateChange;
  const auth = {
    onAuthStateChange(callback) { onAuthStateChange = callback; },
    getSession: async () => ({ data: { session: null }, error: null }),
    resetPasswordForEmail: async (email, options) => {
      calls.reset = { email, options };
      return { error: null };
    },
    signInWithPassword: async (credentials) => {
      calls.signIn = credentials;
      return { error: null };
    },
    updateUser: async (attributes) => {
      calls.update = attributes;
      return { error: null };
    },
  };
  const bucket = {
    list: async (path, { limit, offset = 0 }) => ({
      data: sharedFiles.slice(offset, offset + limit),
      error: null,
    }),
    upload: async (name, body, options) => {
      calls.upload = { name, body, options };
      if (name.startsWith("story-") && !name.startsWith("story-images/")) {
        uploadedStories.set(name, await body.text());
      }
      if (options?.upsert) {
        const existing = sharedFiles.find((file) => file.name === name);
        if (existing) existing.updated = true;
        else sharedFiles.unshift({ id: name, name });
      } else {
        sharedFiles.unshift({ id: name, name });
      }
      return { error: null };
    },
    getPublicUrl: (name, options) => ({
      data: {
        publicUrl: `https://example.supabase.co/storage/v1/object/public/coach-thoughts/${name}${options?.download ? "?download" : ""}`,
      },
    }),
  };
  const createElement = (tagName) => ({
    nodeType: 1,
    tagName,
    children: [],
    listeners: {},
    attributes: {},
    get firstChild() { return this.children[0] || null; },
    get textContent() {
      return this._textContent ?? this.children.map((child) => child.textContent || "").join("");
    },
    set textContent(value) { this._textContent = value; this.children = []; },
    addEventListener(event, callback) { this.listeners[event] = callback; },
    replaceChildren(...children) { this._textContent = undefined; this.children = children; },
    append(...children) { this.children.push(...children); },
    removeChild(child) { this.children.splice(this.children.indexOf(child), 1); },
    querySelector(selector) {
      return this.children.find((child) => child.tagName === selector || child.querySelector?.(selector)) || null;
    },
    querySelectorAll() { return []; },
    getAttribute(name) { return this.attributes[name] || null; },
    scrollIntoView() { this.scrolledIntoView = true; },
    open: false,
  });
  const context = {
    window: {
      location: { origin: "https://example.com", pathname: "/The-COW/", hash },
      COACH_THOUGHTS_CONFIG: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "public-key" },
      createPodcasts: () => ({
        start(bucket) { podcastEvents.push({ type: "start", bucket }); },
        setSignedIn(value) { podcastEvents.push({ type: "signedIn", value }); },
        unavailable(message) { podcastEvents.push({ type: "unavailable", message }); },
      }),
      supabase: { createClient: () => ({ auth, storage: { from: () => bucket } }) },
      getSelection: () => null,
    },
    document: {
      querySelector: (selector) => selector === ".hero-inner"
        ? heroInner
        : elements[selector.replace(/^#(?:thoughts-)?/, "")],
      createElement,
      createTextNode: (textContent) => ({ nodeType: 3, textContent }),
      execCommand() {},
    },
    URLSearchParams,
    URL,
    Blob,
    fetch: async (url, options) => {
      const parsed = new URL(url);
      const name = decodeURIComponent(parsed.pathname.split("/").pop());
      calls.download = name;
      calls.read = { url: parsed, options };
      const text = readOverride ?? uploadedStories.get(name) ??
        downloadText ?? "<script>story text</script>\n\nA second paragraph.";
      return { ok: true, text: async () => text };
    },
    DOMParser: class {
      parseFromString() { return { body: { childNodes: storyNodes } }; }
    },
    crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000001" },
    FormData: class {
      constructor(form) { this.values = form.values; }
      get(name) { return this.values[name]; }
    },
  };
  vm.runInNewContext(storyContentScript, context);
  vm.runInNewContext(script, context);
  return {
    elements,
    calls,
    bucket,
    podcastEvents,
    setReadOverride: (text) => { readOverride = text; },
    authEvent: (event, session) => onAuthStateChange(event, session),
  };
}

test("requests a recovery link using the current site URL", async () => {
  const { elements, calls } = setup();
  await elements["reset-request"].listeners.click();
  assert.equal(calls.reset.email, "coach@example.com");
  assert.equal(calls.reset.options.redirectTo, "https://example.com/The-COW/");
  assert.match(elements.status.textContent, /check its inbox/);
});

test("existing password sign-in continues to work", async () => {
  const { elements, calls, authEvent } = setup("#coach-login");
  await new Promise(setImmediate);
  assert.equal(elements.login.hidden, false);
  elements.login.values = { email: "coach@example.com", password: "password" };
  await elements.login.listeners.submit({ preventDefault() {} });
  assert.equal(calls.signIn.email, "coach@example.com");
  assert.equal(calls.signIn.password, "password");
  authEvent("SIGNED_IN", { user: {} });
  assert.equal(elements.login.hidden, true);
  assert.equal(elements.uploader.hidden, false);
});

test("keeps the sign-in form hidden on the public page", async () => {
  const { elements } = setup();
  await new Promise(setImmediate);
  assert.equal(elements.login.hidden, true);
});

test("keeps authoring controls hidden on the public page for signed-in users", async () => {
  const { elements, podcastEvents, authEvent } = setup();
  await new Promise(setImmediate);
  authEvent("SIGNED_IN", { user: {} });
  assert.equal(elements.uploader.hidden, true);
  assert.equal(podcastEvents.at(-1).value, false);
});

test("connects the podcast form to the existing sign-in and recovery state", async () => {
  const { authEvent, podcastEvents, bucket } = setup("#coach-login");
  await new Promise(setImmediate);
  assert.equal(podcastEvents.find((event) => event.type === "start").bucket, bucket);
  authEvent("SIGNED_IN", { user: {} });
  assert.equal(podcastEvents.at(-1).value, true);
  authEvent("PASSWORD_RECOVERY", { user: {} });
  assert.equal(podcastEvents.at(-1).value, false);
  authEvent("SIGNED_OUT", null);
  assert.equal(podcastEvents.at(-1).value, false);
});

test("shares Excel workbooks unchanged through public read-only download links", async () => {
  for (const [filename, contentType] of [
    ["league.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["league.xls", "application/vnd.ms-excel"],
    ["league.xlsm", "application/vnd.ms-excel.sheet.macroEnabled.12"],
  ]) {
    const { elements, calls } = setup();
    await new Promise(setImmediate);
    const workbook = new Blob(["complete workbook"], { type: contentType });
    workbook.name = filename;
    elements["spreadsheet-file"].files = [workbook];

    await elements.spreadsheet.listeners.submit({ preventDefault() {} });

    assert.match(calls.upload.name, new RegExp(`-${filename}$`));
    assert.equal(calls.upload.body, workbook);
    assert.equal(calls.upload.options.contentType, contentType);
    assert.equal(calls.upload.options.upsert, false);
    assert.equal(elements.spreadsheet.wasReset, true);
    assert.match(elements["spreadsheet-status"].textContent, /public download link is under EPL Fantasy/);
    const sharedWorkbookLink = elements["epl-workbooks"].children[0].children[0];
    assert.equal(sharedWorkbookLink.textContent, filename);
    assert.match(sharedWorkbookLink.href, /\?download$/);
    assert.equal(elements.list.children[0].textContent, "No articles or other shared files have been published.");
  }
});

test("keeps EPL Fantasy spreadsheets separate from articles in the published archive", async () => {
  const { elements } = setup("", [
    { id: "workbook-id", name: "00000000-0000-4000-8000-000000000001-League-Standings.xlsx" },
    { id: "story-id", name: "story-00000000-0000-4000-8000-000000000002-League-update.json" },
    { id: "pdf-id", name: "00000000-0000-4000-8000-000000000003-rules.pdf" },
  ]);
  await new Promise(setImmediate);

  assert.equal(elements["epl-workbooks"].children.length, 1);
  assert.equal(elements["epl-workbooks"].children[0].children[0].textContent, "League-Standings.xlsx");
  assert.equal(elements.list.children.length, 2);
  assert.equal(elements.list.children[0].children[0].tagName, "details");
  assert.equal(elements.list.children[1].children[0].textContent, "rules.pdf");
});

test("lists only the most recently uploaded workbook, regardless of filename", async () => {
  const { elements } = setup("", [
    {
      id: "older-workbook",
      name: "00000000-0000-4000-8000-000000000001-League-Standings.xlsx",
      created_at: "2026-11-08T12:00:00Z",
    },
    {
      id: "newer-workbook",
      name: "00000000-0000-4000-8000-000000000002-league-standings.xlsx",
      created_at: "2026-11-09T12:00:00Z",
    },
    {
      id: "other-workbook",
      name: "00000000-0000-4000-8000-000000000003-Playoff-Bracket.xlsx",
      created_at: "2026-11-09T13:00:00Z",
    },
  ]);
  await new Promise(setImmediate);

  assert.equal(elements["epl-workbooks"].children.length, 1);
  assert.equal(elements["epl-workbooks"].children[0].children[0].textContent, "Playoff-Bracket.xlsx");
  assert.match(
    elements["epl-workbooks"].children[0].children[0].href,
    /00000000-0000-4000-8000-000000000003-Playoff-Bracket\.xlsx\?download$/,
  );
});

test("finds the latest workbook when shared files span multiple pages", async () => {
  const files = Array.from({ length: 100 }, (_, index) => ({
    id: `file-${index}`,
    name: `file-${index}.pdf`,
  }));
  files.push({
    id: "latest-workbook",
    name: "00000000-0000-4000-8000-000000000001-The-GFFL-2026-27-Tables-.xlsx",
    created_at: "2026-11-20T12:00:00Z",
  });
  const { elements } = setup("", files);
  await new Promise(setImmediate);
  assert.equal(elements["epl-workbooks"].children.length, 1);
  assert.equal(elements["epl-workbooks"].children[0].children[0].textContent, "The-GFFL-2026-27-Tables-.xlsx");
});

test("links to the latest of multiple uploads with the same filename", async () => {
  const { elements } = setup("", [
    { id: "older", name: "00000000-0000-4000-8000-000000000001-The-GFFL-2026-27-Tables-.xlsx", created_at: "2026-11-19T12:00:00Z" },
    { id: "newer", name: "00000000-0000-4000-8000-000000000002-The-GFFL-2026-27-Tables-.xlsx", created_at: "2026-11-20T12:00:00Z" },
  ]);
  await new Promise(setImmediate);
  assert.equal(elements["epl-workbooks"].children.length, 1);
  assert.match(elements["epl-workbooks"].children[0].children[0].href, /000000000002-The-GFFL-2026-27-Tables-\.xlsx\?download$/);
});

test("rejects unsupported and oversized files before uploading", async () => {
  const { elements, calls } = setup();
  await new Promise(setImmediate);
  const unsupportedFile = new Blob(["not a workbook"]);
  unsupportedFile.name = "notes.pdf";
  elements["spreadsheet-file"].files = [unsupportedFile];

  await elements.spreadsheet.listeners.submit({ preventDefault() {} });

  assert.match(elements["spreadsheet-status"].textContent, /Choose an \.xlsx, \.xls, or \.xlsm/);
  assert.equal(calls.upload, undefined);
  const oversizedFile = new Blob([new Uint8Array(20 * 1024 * 1024 + 1)]);
  oversizedFile.name = "league.xlsx";
  elements["spreadsheet-file"].files = [oversizedFile];

  await elements.spreadsheet.listeners.submit({ preventDefault() {} });

  assert.match(elements["spreadsheet-status"].textContent, /no larger than 20 MB/);
  assert.equal(calls.upload, undefined);
});

test("reports spreadsheet upload errors without discarding the selected workbook", async () => {
  const { elements, bucket } = setup();
  await new Promise(setImmediate);
  const workbook = new Blob(["complete workbook"]);
  workbook.name = "league.xlsx";
  elements["spreadsheet-file"].files = [workbook];
  bucket.upload = async () => ({ error: { message: "Permission denied" } });

  await elements.spreadsheet.listeners.submit({ preventDefault() {} });

  assert.match(elements["spreadsheet-status"].textContent, /Could not share workbook: Permission denied/);
  assert.equal(elements["spreadsheet-status"].dataset.state, "error");
  assert.equal(elements.spreadsheet.wasReset, undefined);
  assert.equal(elements.spreadsheet.button.disabled, false);
});

test("reports a spreadsheet list refresh failure after an upload", async () => {
  const { elements, bucket } = setup();
  await new Promise(setImmediate);
  const workbook = new Blob(["complete workbook"]);
  workbook.name = "league.xlsx";
  elements["spreadsheet-file"].files = [workbook];
  bucket.list = async () => ({ data: null, error: { message: "List unavailable" } });

  await elements.spreadsheet.listeners.submit({ preventDefault() {} });

  assert.match(elements["spreadsheet-status"].textContent, /uploaded, but the EPL Fantasy spreadsheet list couldn't refresh/);
  assert.match(elements["epl-workbooks"].children[0].textContent, /Could not load EPL Fantasy spreadsheets/);
  assert.match(elements.status.textContent, /List unavailable/);
});

test("recovery requires matching passwords and updates the account", async () => {
  const { elements, calls, authEvent } = setup();
  await new Promise(setImmediate);
  authEvent("PASSWORD_RECOVERY", { user: {} });
  assert.equal(elements.reset.hidden, false);
  assert.equal(elements.uploader.hidden, true);
  elements.reset.values = { password: "new-password", confirmation: "different" };
  await elements.reset.listeners.submit({ preventDefault() {} });
  assert.equal(calls.update, undefined);
  assert.match(elements.status.textContent, /do not match/);
  elements.reset.values.confirmation = "new-password";
  await elements.reset.listeners.submit({ preventDefault() {} });
  assert.equal(calls.update.password, "new-password");
  assert.equal(elements.reset.hidden, true);
  assert.equal(elements.uploader.hidden, true);
});

test("expired recovery links show an actionable error", async () => {
  const { elements } = setup("#error=access_denied&error_description=Link+expired");
  await new Promise(setImmediate);
  assert.match(elements.status.textContent, /Link expired.*Request a new link/);
});

test("publishes a full article as a formatted shared file", async () => {
  const { elements, calls } = setup();
  await new Promise(setImmediate);
  elements["story-title"].value = "A complete story";
  elements["story-editor"].textContent = "with a second paragraph.";
  elements["story-editor"].innerHTML = "<p>with a second paragraph.</p>";

  await elements.story.listeners.submit({ preventDefault() {} });

  assert.equal(
    calls.upload.name,
    "story-00000000-0000-4000-8000-000000000001-A-complete-story.json",
  );
  assert.equal(calls.upload.options.contentType, "application/json;charset=utf-8");
  assert.deepEqual(JSON.parse(await calls.upload.body.text()), {
    title: "A complete story",
    html: "<p>with a second paragraph.</p>",
    sport: "",
  });
  assert.equal(elements.story.wasReset, true);
  assert.equal(elements.story.hidden, true);
  assert.equal(elements["story-again"].hidden, false);
  assert.match(elements["story-status"].textContent, /Article published successfully/);
  const publishedStory = elements.list.children[0].children[0];
  assert.equal(publishedStory.open, true);
  assert.equal(publishedStory.scrolledIntoView, true);

  await elements["story-again"].listeners.click();
  assert.equal(elements.story.hidden, false);
  assert.equal(elements["story-again"].hidden, true);
  assert.equal(elements["story-title"].focused, true);
});

test("publishes fantasy articles into the EPL Fantasy list", async () => {
  assert.match(page, /<option value="fantasy">EPL Fantasy<\/option>/);
  const { elements, calls } = setup();
  await new Promise(setImmediate);
  elements["story-title"].value = "Week 4 Waiver Wire";
  elements["story-placement"].value = "fantasy";
  elements["story-editor"].textContent = "Players to watch this week.";
  elements["story-editor"].innerHTML = "<p>Players to watch this week.</p>";

  await elements.story.listeners.submit({ preventDefault() {} });

  assert.equal(
    calls.upload.name,
    "story-fantasy-00000000-0000-4000-8000-000000000001-Week-4-Waiver-Wire.json",
  );
  const details = elements["fantasy-updates-list"].children[0].children[0];
  assert.equal(details.tagName, "details");
  assert.equal(details.open, true);
  assert.equal(details.children[0].hidden, true);
  await details.listeners.toggle();
  assert.equal(details.children[1].children[0].children[1].textContent, "Week 4 Waiver Wire");
});

test("shows full fantasy articles and opens the newest regular story instead of Brewers", async () => {
  const fantasy = "story-fantasy-00000000-0000-4000-8000-000000000001-Pep.json";
  const brewers = "story-00000000-0000-4000-8000-000000000002-The-Brewers-Will-Be-Even-Better-in-2027.json";
  const newer = "story-00000000-0000-4000-8000-000000000003-Newer-story.json";
  const { elements, calls } = setup("", [
    { id: "fantasy", name: fantasy },
    { id: "newer", name: newer },
    { id: "brewers", name: brewers },
  ], JSON.stringify({ title: "Pep", html: "<p>Article body</p>" }), [
    { nodeType: 3, textContent: "Full Pep article" },
  ]);
  await new Promise(setImmediate);

  const fantasyDetails = elements["fantasy-updates-list"].children[0].children[0];
  assert.equal(fantasyDetails.open, true);
  assert.equal(fantasyDetails.children[0].hidden, true);
  await fantasyDetails.listeners.toggle();
  assert.equal(calls.download, fantasy);
  assert.equal(fantasyDetails.children[1].children[0].children[1].textContent, "Pep");
  assert.equal(fantasyDetails.children[1].children[1].children[0].textContent, "Full Pep article");
  assert.equal(elements.list.children.length, 2);
  assert.equal(elements.list.children[0].children[0].open, true);
  const brewersDetails = elements.list.children[1].children[0];
  assert.equal(brewersDetails.open, false);
  assert.notEqual(brewersDetails.children[0].hidden, true);
});

test("allows a failed EPL Fantasy article load to be retried", async () => {
  const { elements, setReadOverride } = setup("", [{
    id: "fantasy",
    name: "story-fantasy-00000000-0000-4000-8000-000000000001-Pep.json",
  }], "invalid JSON");
  await new Promise(setImmediate);
  const details = elements["fantasy-updates-list"].children[0].children[0];
  await details.listeners.toggle();
  assert.equal(details.children[0].hidden, false);
  assert.match(details.children[1].children[1].textContent, /Could not load/);
  setReadOverride(JSON.stringify({ title: "Pep", html: "<p>Body</p>" }));
  await details.listeners.toggle();
  assert.equal(details.children[0].hidden, true);
  assert.equal(details.children[1].children[0].children[1].textContent, "Pep");
});

test("removes only leading blank lines from an EPL article", async () => {
  const paragraph = (children) => ({ nodeType: 1, tagName: "P", childNodes: children });
  const text = (value) => ({ nodeType: 3, textContent: value });
  const lineBreak = { nodeType: 1, tagName: "BR", childNodes: [] };
  const { elements } = setup("", [{
    id: "fantasy",
    name: "story-fantasy-00000000-0000-4000-8000-000000000001-Pep.json",
  }], JSON.stringify({ title: "Pep", html: "<p>Body</p>" }), [
    text("\n"),
    paragraph([lineBreak]),
    paragraph([text("\u00a0")]),
    paragraph([text("The opening paragraph.")]),
    paragraph([lineBreak]),
    paragraph([text("The next paragraph.")]),
  ]);
  await new Promise(setImmediate);
  const details = elements["fantasy-updates-list"].children[0].children[0];
  await details.listeners.toggle();
  const body = details.children[1].children[1];
  assert.equal(body.children.length, 3);
  assert.equal(body.children[0].textContent, "The opening paragraph.");
  assert.equal(body.children[1].children[0].tagName, "br");
  assert.equal(body.children[2].textContent, "The next paragraph.");
});

test("keeps an image at the start of an EPL article", async () => {
  const { elements } = setup("", [{
    id: "fantasy",
    name: "story-fantasy-00000000-0000-4000-8000-000000000001-Pep.json",
  }], JSON.stringify({ title: "Pep", html: "<p>Image</p>" }), [{
    nodeType: 1,
    tagName: "P",
    childNodes: [{
      nodeType: 1,
      tagName: "IMG",
      getAttribute: (name) => name === "src"
        ? "https://example.supabase.co/storage/v1/object/public/coach-thoughts/story-images/photo.png"
        : "",
    }],
  }]);
  await new Promise(setImmediate);
  const details = elements["fantasy-updates-list"].children[0].children[0];
  await details.listeners.toggle();
  assert.equal(details.children[1].children[1].children[0].children[0].tagName, "img");
});

test("allows signed-in owners to edit an EPL Fantasy article in place", async () => {
  const storyName = "story-fantasy-00000000-0000-4000-8000-000000000001-Pep.json";
  const { elements, authEvent, calls } = setup("#coach-login", [
    { id: "fantasy", name: storyName },
  ], JSON.stringify({ title: "Pep", html: "<p>Body</p>" }));
  await new Promise(setImmediate);
  authEvent("SIGNED_IN", { user: {} });
  const details = elements["fantasy-updates-list"].children[0].children[0];
  const editButton = details.children[1].children[0].children[2];
  assert.equal(editButton.hidden, false);
  await editButton.listeners.click();
  assert.equal(elements["story-placement"].value, "fantasy");
  assert.equal(elements.story.scrolledIntoView, true);
  elements["story-editor"].textContent = "Updated";
  elements["story-editor"].innerHTML = "<p>Updated</p>";
  await elements.story.listeners.submit({ preventDefault() {} });
  assert.equal(calls.upload.name, storyName);
  assert.equal(calls.upload.options.upsert, true);
  assert.match(elements["story-status"].textContent, /Article updated successfully/);
});

test("edits a published article in place and preserves its file name", async () => {
  const storyName = "story-00000000-0000-4000-8000-000000000001-GFFL-Update.json";
  const { elements, calls, authEvent } = setup("#coach-login", [
    { id: "story-id", name: storyName },
  ], JSON.stringify({ title: "The GFFL Update", html: "<p>Existing article.</p>", sport: "basketball" }));
  await new Promise(setImmediate);
  authEvent("SIGNED_IN", { user: {} });

  const editButton = elements.list.children[0].children[0].children[1].children[0].children[2];
  assert.equal(editButton.textContent, "Edit article");
  assert.equal(editButton.hidden, false);
  await editButton.listeners.click();

  assert.equal(elements.story.hidden, false);
  assert.equal(elements["story-placement"].value, "");
  assert.equal(elements["story-placement"].disabled, true);
  assert.equal(elements["story-title"].value, "The GFFL Update");
  assert.equal(elements["story-sport"].value, "basketball");
  assert.equal(elements.story.button.textContent, "Save changes");
  elements["story-sport"].value = "baseball";
  elements["story-editor"].textContent = "Updated with a picture.";
  elements["story-editor"].innerHTML = "<p>Updated with a picture.</p><figure><img src=\"https://example.supabase.co/image.png\"></figure>";
  await elements.story.listeners.submit({ preventDefault() {} });

  assert.equal(calls.upload.name, storyName);
  assert.equal(calls.upload.options.upsert, true);
  assert.equal(calls.upload.options.cacheControl, "0");
  assert.equal(calls.read.options.cache, "no-store");
  assert.ok(calls.read.url.searchParams.get("version"));
  assert.deepEqual(JSON.parse(await calls.upload.body.text()), {
    title: "The GFFL Update",
    html: "<p>Updated with a picture.</p><figure><img src=\"https://example.supabase.co/image.png\"></figure>",
    sport: "baseball",
  });
  assert.match(elements["story-status"].textContent, /Article updated successfully/);
  assert.equal(elements.story.button.textContent, "Publish story");
});

test("keeps the draft when the published copy cannot be verified", async () => {
  const storyName = "story-00000000-0000-4000-8000-000000000001-Update.json";
  const oldStory = JSON.stringify({ title: "Update", html: "<p>Old article.</p>" });
  const { elements, authEvent, setReadOverride } = setup("", [
    { id: "story-id", name: storyName },
  ], oldStory);
  await new Promise(setImmediate);
  authEvent("SIGNED_IN", { user: {} });
  const editButton = elements.list.children[0].children[0].children[1].children[0].children[2];
  await editButton.listeners.click();
  elements["story-editor"].textContent = "New article";
  elements["story-editor"].innerHTML = "<p>New article</p>";
  setReadOverride(oldStory);

  await elements.story.listeners.submit({ preventDefault() {} });

  assert.equal(elements.story.wasReset, undefined);
  assert.equal(elements["story-editor"].innerHTML, "<p>New article</p>");
  assert.equal(elements.story.hidden, false);
  assert.equal(elements["story-status"].dataset.state, "error");
  assert.match(elements["story-status"].textContent, /unable to verify.*draft is still here/i);
});

test("keeps an edited article and reports a storage permission error", async () => {
  const storyName = "story-00000000-0000-4000-8000-000000000001-Update.json";
  const { elements, bucket, authEvent } = setup("", [
    { id: "story-id", name: storyName },
  ], JSON.stringify({ title: "Update", html: "<p>Original.</p>" }));
  await new Promise(setImmediate);
  authEvent("SIGNED_IN", { user: {} });
  const editButton = elements.list.children[0].children[0].children[1].children[0].children[2];
  await editButton.listeners.click();
  elements["story-editor"].textContent = "Changed.";
  elements["story-editor"].innerHTML = "<p>Changed.</p>";
  bucket.upload = async () => ({ error: { message: "Permission denied" } });

  await elements.story.listeners.submit({ preventDefault() {} });

  assert.equal(elements["story-editor"].innerHTML, "<p>Changed.</p>");
  assert.equal(elements.story.hidden, false);
  assert.match(elements["story-status"].textContent, /Could not update article: Permission denied/);
});

test("waits for picture uploads before saving an article", async () => {
  const { elements, bucket, calls } = setup();
  await new Promise(setImmediate);
  elements["story-title"].value = "Headline";
  elements["story-editor"].textContent = "Article";
  elements["story-editor"].innerHTML = "<p>Article</p>";
  const image = new Blob(["picture"], { type: "image/png" });
  image.name = "photo.png";
  elements["story-image"].files = [image];
  let finishUpload;
  const originalUpload = bucket.upload;
  bucket.upload = async (...args) => {
    await new Promise((resolve) => { finishUpload = resolve; });
    return originalUpload(...args);
  };

  const uploading = elements["story-image"].listeners.change();
  assert.equal(elements.story.button.disabled, true);
  await elements.story.listeners.submit({ preventDefault() {} });
  assert.equal(calls.upload, undefined);
  assert.match(elements["story-status"].textContent, /wait.*picture upload/i);
  finishUpload();
  await uploading;
  assert.equal(elements.story.button.disabled, false);
  assert.equal(elements["story-editor"].children[0].children[0].tagName, "img");
});

test("edits a legacy text story so pictures can be added", async () => {
  const storyName = "story-00000000-0000-4000-8000-000000000001-Week-5-Update.txt";
  const { elements, calls, authEvent } = setup("#coach-login", [
    { id: "story-id", name: storyName },
  ], "Week 5 Update\n\nThe first paragraph.\n\nThe second paragraph.");
  await new Promise(setImmediate);
  authEvent("SIGNED_IN", { user: {} });

  const editButton = elements.list.children[0].children[0].children[1].children[0].children[2];
  assert.equal(editButton.textContent, "Edit article");
  assert.equal(editButton.hidden, false);
  await editButton.listeners.click();

  assert.equal(elements["story-title"].value, "Week 5 Update");
  assert.equal(elements["story-editor"].children.length, 2);
  assert.equal(elements["story-editor"].children[0].textContent, "The first paragraph.");

  elements["story-editor"].textContent = "Updated with a picture.";
  elements["story-editor"].innerHTML = "<p>Updated with a picture.</p><figure><img src=\"https://example.supabase.co/image.png\"></figure>";
  await elements.story.listeners.submit({ preventDefault() {} });

  assert.equal(calls.upload.name, storyName);
  assert.equal(calls.upload.options.upsert, true);
  assert.deepEqual(JSON.parse(await calls.upload.body.text()), {
    title: "Week 5 Update",
    html: "<p>Updated with a picture.</p><figure><img src=\"https://example.supabase.co/image.png\"></figure>",
    sport: "",
  });
});

test("opens edited legacy stories after their content is saved as JSON", async () => {
  const { elements, calls } = setup("", [{
    id: "story-id",
    name: "story-00000000-0000-4000-8000-000000000001-Week-5-Update.txt",
  }], JSON.stringify({ title: "Week 5 Update", html: "<p>Updated article.</p>" }));
  await new Promise(setImmediate);

  const details = elements.list.children[0].children[0];
  await details.listeners.toggle();

  const storyArticle = details.children[1];
  assert.equal(storyArticle.children[0].children[1].textContent, "Week 5 Update");
  assert.equal(calls.download, "story-00000000-0000-4000-8000-000000000001-Week-5-Update.txt");
});

test("shows clear validation when an article has no headline", async () => {
  const { elements, calls } = setup();
  await new Promise(setImmediate);
  elements["story-editor"].textContent = "Article text";
  elements["story-editor"].innerHTML = "<p>Article text</p>";

  await elements.story.listeners.submit({ preventDefault() {} });

  assert.match(elements["story-status"].textContent, /Enter a headline/);
  assert.equal(elements["story-title"].focused, true);
  assert.equal(calls.upload, undefined);
});

test("shows publishing errors beside the editor and preserves the draft", async () => {
  const { elements, bucket } = setup();
  await new Promise(setImmediate);
  elements["story-title"].value = "A headline";
  elements["story-editor"].textContent = "Article text";
  elements["story-editor"].innerHTML = "<p>Article text</p>";
  bucket.upload = async () => ({ error: { message: "Permission denied" } });

  await elements.story.listeners.submit({ preventDefault() {} });

  assert.match(elements["story-status"].textContent, /Could not publish story: Permission denied/);
  assert.equal(elements["story-status"].dataset.state, "error");
  assert.equal(elements.story.wasReset, undefined);
  assert.equal(elements.story.button.disabled, false);
});

test("distinguishes a successful upload from a failed list refresh", async () => {
  const { elements, bucket } = setup();
  await new Promise(setImmediate);
  elements["story-title"].value = "A headline";
  elements["story-editor"].textContent = "Article text";
  elements["story-editor"].innerHTML = "<p>Article text</p>";
  bucket.list = async () => ({ data: null, error: { message: "List unavailable" } });

  await elements.story.listeners.submit({ preventDefault() {} });

  assert.match(elements["story-status"].textContent, /Article published, but it couldn't be opened/);
  assert.match(elements.status.textContent, /List unavailable/);
  assert.equal(elements.story.wasReset, true);
});

test("loads published stories as plain text in the shared list", async () => {
  const { elements, calls } = setup("", [{
    id: "story-id",
    name: "story-00000000-0000-4000-8000-000000000001-A-complete-story.txt",
  }]);
  await new Promise(setImmediate);

  const details = elements.list.children[0].children[0];
  const storyArticle = details.children[1];
  const [storyHeader, storyBody] = storyArticle.children;
  details.open = true;
  await details.listeners.toggle();

  assert.equal(
    calls.download,
    "story-00000000-0000-4000-8000-000000000001-A-complete-story.txt",
  );
  assert.equal(details.children[0].textContent, "A complete story");
  assert.equal(storyHeader.children[0].textContent, "COACH'S NOTEBOOK");
  assert.equal(storyHeader.children[1].textContent, "<script>story text</script>");
  assert.equal(storyBody.children.length, 1);
  assert.equal(storyBody.children[0].textContent, "A second paragraph.");
});

test("opens the newest published article inline instead of leaving it as a link", async () => {
  const newestStory = {
    id: "newest-story",
    name: "story-00000000-0000-4000-8000-000000000002-Newest-story.json",
  };
  const olderStory = {
    id: "older-story",
    name: "story-00000000-0000-4000-8000-000000000001-Older-story.json",
  };
  const { elements, calls } = setup("", [newestStory, olderStory], JSON.stringify({
    title: "Newest story",
    html: "<p>Article body</p>",
  }));
  await new Promise(setImmediate);

  const newestDetails = elements.list.children[0].children[0];
  const olderDetails = elements.list.children[1].children[0];
  assert.equal(newestDetails.tagName, "details");
  assert.equal(newestDetails.open, true);
  assert.equal(olderDetails.open, false);

  await newestDetails.listeners.toggle();

  assert.equal(calls.download, newestStory.name);
  assert.equal(newestDetails.children[1].children[0].children[1].textContent, "Newest story");
});

test("allows the Brewers article to be collapsed when it is the newest story", async () => {
  const { elements } = setup("", [{
    id: "brewers-story",
    name: "story-00000000-0000-4000-8000-000000000001-The-Brewers-Will-Be-Even-Better-in-2027.json",
  }], JSON.stringify({
    title: "The Brewers Will Be Even Better in 2027",
    html: "<p>Article body</p>",
  }));
  await new Promise(setImmediate);

  const details = elements.list.children[0].children[0];
  assert.equal(details.open, true);
  assert.notEqual(details.children[0].hidden, true);
  await details.listeners.toggle();
  assert.equal(details.children[1].children[0].children[1].textContent, "The Brewers Will Be Even Better in 2027");
});

test("uploads an image for a newspaper column", async () => {
  const { elements, calls } = setup();
  await new Promise(setImmediate);
  const image = new Blob(["picture"], { type: "image/png" });
  image.name = "team-photo.png";
  elements["story-image"].files = [image];

  await elements["story-image"].listeners.change();

  assert.equal(calls.upload.name, "story-images/00000000-0000-4000-8000-000000000001-team-photo.png");
  assert.equal(calls.upload.options.contentType, "image/png");
  const figure = elements["story-editor"].children[0];
  assert.equal(figure.children[0].tagName, "img");
  assert.match(figure.children[0].src, /story-images\/00000000-0000-4000-8000-000000000001-team-photo\.png$/);
});

test("uploads pasted pictures into shared storage for a newspaper column", async () => {
  const { elements, calls } = setup();
  await new Promise(setImmediate);
  const image = new Blob(["picture"], { type: "image/png" });
  image.name = "pasted-picture.png";
  let prevented = false;

  await elements["story-editor"].listeners.paste({
    clipboardData: {
      items: [{ type: "image/png", getAsFile: () => image }],
    },
    preventDefault() { prevented = true; },
  });

  assert.equal(prevented, true);
  assert.equal(calls.upload.name, "story-images/00000000-0000-4000-8000-000000000001-pasted-picture.png");
  assert.equal(calls.upload.options.contentType, "image/png");
  const figure = elements["story-editor"].children[0];
  assert.equal(figure.children[0].tagName, "img");
  assert.match(figure.children[0].src, /story-images\/00000000-0000-4000-8000-000000000001-pasted-picture\.png$/);
});

test("renders only safe column formatting and site-hosted pictures", async () => {
  const nodes = [
    { nodeType: 1, tagName: "P", childNodes: [{ nodeType: 3, textContent: "Column text" }] },
    {
      nodeType: 1,
      tagName: "IMG",
      attributes: {
        src: "https://example.supabase.co/storage/v1/object/public/coach-thoughts/story-images/photo.png",
        alt: "Team photo",
      },
      getAttribute(name) { return this.attributes[name] || null; },
    },
    { nodeType: 1, tagName: "SCRIPT", childNodes: [{ nodeType: 3, textContent: "unsafe()" }] },
    {
      nodeType: 1,
      tagName: "IMG",
      attributes: { src: "https://attacker.example/photo.png", alt: "External" },
      getAttribute(name) { return this.attributes[name] || null; },
    },
  ];
  const { elements } = setup("", [{
    id: "story-id",
    name: "story-00000000-0000-4000-8000-000000000001-A-column.json",
  }], JSON.stringify({ title: "Game-day column", html: "<p>content</p>" }), nodes);
  await new Promise(setImmediate);

  const details = elements.list.children[0].children[0];
  details.open = true;
  await details.listeners.toggle();

  const storyArticle = details.children[1];
  assert.equal(storyArticle.children[0].children[1].textContent, "Game-day column");
  assert.equal(storyArticle.children[1].children.length, 2);
  assert.equal(storyArticle.children[1].children[0].children[0].textContent, "Column text");
  assert.equal(
    storyArticle.children[1].children[1].src,
    "https://example.supabase.co/storage/v1/object/public/coach-thoughts/story-images/photo.png",
  );
});
