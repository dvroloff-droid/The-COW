window.COACH_THOUGHTS_STORIES = (() => {
  const sports = ["baseball", "football", "basketball", "hockey", "soccer"];

  const parseStoryArticle = (text, fileName) => {
    const isJsonStory = fileName.toLowerCase().endsWith(".json");
    let article;
    try {
      article = JSON.parse(text);
    } catch (error) {
      if (isJsonStory) throw error;
      return null;
    }
    if (
      article &&
      typeof article.title === "string" &&
      typeof article.html === "string"
    ) {
      return {
        ...article,
        sport: sports.includes(article.sport) ? article.sport : "",
      };
    }
    if (isJsonStory) {
      throw new Error("The published column has an invalid format.");
    }
    return null;
  };

  const parsePlainStory = (text) => {
    const lines = text.split(/\r?\n/);
    const titleIndex = lines.findIndex((line) => line.trim());
    return {
      title: titleIndex < 0 ? "Untitled story" : lines[titleIndex].trim(),
      paragraphs: titleIndex < 0
        ? []
        : lines.slice(titleIndex + 1).join("\n").trim().split(/\n\s*\n/).filter(Boolean),
    };
  };

  const appendSafeStoryNodes = (source, target, supabaseUrl, bucketName) => {
    const allowedTags = new Set([
      "A", "B", "BLOCKQUOTE", "BR", "DIV", "EM", "FIGCAPTION", "FIGURE",
      "CAPTION", "FONT", "H2", "H3", "I", "IMG", "LI", "OL", "P", "S", "SPAN", "STRONG",
      "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "U", "UL",
    ]);
    const blockedTags = new Set(["IFRAME", "OBJECT", "SCRIPT", "STYLE", "SVG"]);
    for (const child of source.childNodes) {
      if (child.nodeType === 3) {
        target.append(document.createTextNode(child.textContent));
        continue;
      }
      if (child.nodeType !== 1 || blockedTags.has(child.tagName)) continue;
      if (child.tagName === "IMG") {
        const sourceUrl = child.getAttribute("src");
        if (!sourceUrl) continue;
        try {
          const imageUrl = new URL(sourceUrl, supabaseUrl);
          const storagePath = `/storage/v1/object/public/${bucketName}/story-images/`;
          if (
            imageUrl.origin !== new URL(supabaseUrl).origin ||
            !imageUrl.pathname.startsWith(storagePath)
          ) {
            continue;
          }
          const image = document.createElement("img");
          image.src = imageUrl.href;
          image.alt = child.getAttribute("alt") || "";
          target.append(image);
        } catch {
          continue;
        }
        continue;
      }

      if (!allowedTags.has(child.tagName)) {
        appendSafeStoryNodes(child, target, supabaseUrl, bucketName);
        continue;
      }
      const tagName = child.tagName === "DIV" ? "p"
        : child.tagName === "FONT" ? "span"
        : child.tagName.toLowerCase();
      const element = document.createElement(tagName);
      if (child.tagName === "TD" || child.tagName === "TH") {
        for (const attribute of ["colspan", "rowspan"]) {
          const value = child.getAttribute(attribute);
          if (/^[1-9]\d{0,2}$/.test(value || "") && Number(value) <= 100) {
            element.setAttribute(attribute, value);
          }
        }
        const scope = child.getAttribute("scope");
        if (child.tagName === "TH" && ["row", "col", "rowgroup", "colgroup"].includes(scope)) {
          element.setAttribute("scope", scope);
        }
      }
      const fontSize = child.style?.fontSize || "";
      const sizeMatch = /^(\d+(?:\.\d+)?)(pt|px|em|rem|%)$/.exec(fontSize);
      if (sizeMatch) {
        const size = Number(sizeMatch[1]);
        const limits = { pt: [5, 72], px: [6, 96], em: [0.4, 4], rem: [0.4, 4], "%": [40, 400] };
        const [min, max] = limits[sizeMatch[2]];
        if (size >= min && size <= max) element.style.fontSize = fontSize;
      }
      if (child.tagName === "A") {
        const href = child.getAttribute("href");
        if (href) {
          try {
            const linkUrl = new URL(href, window.location.href);
            if (linkUrl.protocol === "https:" || linkUrl.protocol === "http:") {
              element.href = linkUrl.href;
              element.target = "_blank";
              element.rel = "noopener noreferrer";
            }
          } catch {
            // Render the link label without an unsafe destination.
          }
        }
      }
      appendSafeStoryNodes(child, element, supabaseUrl, bucketName);
      target.append(element);
    }
  };

  const attachCaptions = (body, captionPatterns, captionClass = "") => {
    const captionElements = Array.from(body.querySelectorAll(
      "p, figcaption, h2, h3, a, span, div, td, th, li, blockquote",
    ));
    const images = Array.from(body.querySelectorAll("img"));

    for (const caption of captionElements) {
      const textNodes = [];
      const collectTextNodes = (node) => {
        const children = Array.from(node.childNodes || node.children || []);
        if (node.nodeType === 3) {
          textNodes.push(node);
          return;
        }
        if (!children.length && node.textContent) {
          textNodes.push(node);
          return;
        }
        for (const child of children) {
          if (child.nodeType === 3) textNodes.push(child);
          else if (child.nodeType === 1) collectTextNodes(child);
          else if (child.textContent) textNodes.push(child);
        }
      };
      collectTextNodes(caption);
      const text = textNodes.map((node) => node.textContent).join("");
      let match = null;
      for (const pattern of captionPatterns) {
        const substringPattern = new RegExp(
          pattern.source.replace(/^\^/, "").replace(/\$$/, ""),
          pattern.flags,
        );
        const candidate = substringPattern.exec(text);
        if (candidate) {
          match = candidate;
          break;
        }
      }
      if (!match) continue;

      const exactMatch = match.index === 0 && match[0].length === text.length;
      const useRange = !exactMatch || Boolean(caption.querySelector("img"));
      let start = null;
      let end = null;
      if (useRange) {
        const pointAt = (offset, endPoint = false) => {
          let consumed = 0;
          for (const node of textNodes) {
            const nodeLength = node.textContent.length;
            const nodeEnd = consumed + nodeLength;
            if (offset < nodeEnd || (endPoint && offset === nodeEnd)) {
              return { node, offset: offset - consumed };
            }
            consumed = nodeEnd;
          }
          const node = textNodes[textNodes.length - 1];
          return { node, offset: node.textContent.length };
        };
        start = pointAt(match.index);
        end = pointAt(match.index + match[0].length, true);
      }
      const image = images
        .filter((element) =>
          element.compareDocumentPosition(start?.node || caption) & Node.DOCUMENT_POSITION_FOLLOWING)
        .pop();
      if (!image) continue;
      let figure = image.closest("figure");
      const existingCaption = figure?.querySelector("figcaption");
      const moveCaption = (target) => {
        if (useRange) {
          const range = document.createRange();
          range.setStart(start.node, start.offset);
          range.setEnd(end.node, end.offset);
          target.append(range.extractContents());
          if (!caption.textContent.trim() && !caption.querySelector("img")) caption.remove();
        } else if (caption.tagName === "A") {
          target.append(caption);
        } else {
          while (caption.firstChild) target.append(caption.firstChild);
          caption.remove();
        }
      };
      if (existingCaption) {
        if (existingCaption === caption || existingCaption.contains(caption)) {
          if (captionClass) existingCaption.classList.add(captionClass);
          continue;
        }
        if (existingCaption.textContent.trim()) existingCaption.append(document.createElement("br"));
        moveCaption(existingCaption);
        if (captionClass) existingCaption.classList.add(captionClass);
        continue;
      }
      if (!figure) {
        const link = image.closest("a");
        const imageNode = link && link.textContent.trim() === "" ? link : image;
        const paragraph = imageNode.closest("p");
        const position = paragraph || imageNode;
        figure = document.createElement("figure");
        position.before(figure);
        figure.append(imageNode);
        if (paragraph && !paragraph.textContent.trim() && !paragraph.querySelector("img")) paragraph.remove();
      }

      const figcaption = document.createElement("figcaption");
      if (captionClass) figcaption.className = captionClass;
      moveCaption(figcaption);
      figure.append(figcaption);
    }
  };

  const attachFantasyCaptions = (body) => attachCaptions(body, [
    /^["“]?\s*is this worth a red card\?\s*[-–—]\s*threads\s*["”]?$/i,
    /^arsenal defender viktor gyorkes making a match-saving right-handed save\.?$/i,
    /^tito santana would be proud of this gabriel forearm\.?$/i,
    /^the great thierry henry scoring for the invincibles\s*[-–—]\s*getty images\.?$/i,
  ]);
  const attachManfredCaption = (body) => attachCaptions(body, [
    /^mlb commissioner rob manfred delivering the expected but still depressing news\.?$/i,
  ], "manfred-caption");

  return { sports, parseStoryArticle, parsePlainStory, appendSafeStoryNodes, attachFantasyCaptions, attachManfredCaption };
})();
