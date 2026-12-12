(() => {
  "use strict";

  // Runs in MAIN world on x.com / twitter.com to synchronously resolve
  // quoted-tweet URLs from X's React Fiber tree when no <a href="/status/..."> exists.
  if (window.self !== window.top) return;

  const STATUS_URL_RE =
    /(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]{1,30})\/status\/(\d+)/i;
  const SNOWFLAKE_RE = /^\d{10,25}$/;

  function getReactFiber(el) {
    if (!el || typeof el !== "object") return null;
    for (const key of Object.keys(el)) {
      if (
        key.startsWith("__reactFiber$") ||
        key.startsWith("__reactInternalInstance$")
      ) {
        return el[key];
      }
    }
    return null;
  }

  function extractHandleFromDom(el) {
    const text = el?.textContent || "";
    const m = text.match(/@([A-Za-z0-9_]{1,30})/);
    return m ? m[1] : "i";
  }

  function extractScreenName(obj) {
    if (!obj || typeof obj !== "object") return null;
    return (
      obj.user?.screen_name ||
      obj.core?.user_results?.result?.legacy?.screen_name ||
      obj.core?.user_results?.result?.core?.screen_name ||
      obj.author?.screen_name ||
      obj.screen_name ||
      null
    );
  }

  function searchPropsForQuote(rootProps, outerId, fallbackHandle) {
    if (!rootProps || typeof rootProps !== "object") return null;

    const visited = new WeakSet();
    const queue = [{ val: rootProps, depth: 0 }];
    let steps = 0;
    let fallbackQuoteId = null;

    while (queue.length > 0 && steps < 140) {
      const { val, depth } = queue.shift();
      steps++;

      if (!val) continue;

      if (typeof val === "string") {
        const m = val.match(STATUS_URL_RE);
        if (m && m[2] !== outerId) {
          return `${window.location.origin}/${m[1]}/status/${m[2]}`;
        }
        continue;
      }

      if (typeof val !== "object") continue;
      if (val instanceof Node || val === window || val.$$typeof) continue;
      if (visited.has(val)) continue;
      visited.add(val);

      // Check quoted_status_permalink first
      const permalink =
        val.quoted_status_permalink?.expanded ||
        val.quoted_status_permalink?.url;
      if (typeof permalink === "string") {
        const m = permalink.match(STATUS_URL_RE);
        if (m && m[2] !== outerId) {
          return `${window.location.origin}/${m[1]}/status/${m[2]}`;
        }
      }

      // Check if this object itself is a tweet entity (different from outer tweet)
      const rawId =
        (typeof val.id_str === "string" && val.id_str) ||
        (typeof val.rest_id === "string" && val.rest_id) ||
        (typeof val.id === "string" && val.id) ||
        null;

      if (rawId && SNOWFLAKE_RE.test(rawId) && rawId !== outerId) {
        const looksLikeTweet =
          "full_text" in val ||
          "text" in val ||
          "created_at" in val ||
          "conversation_id_str" in val ||
          "legacy" in val ||
          "user" in val ||
          "core" in val ||
          "retweet_count" in val;
        if (looksLikeTweet) {
          const handle =
            extractScreenName(val) ||
            extractScreenName(val.legacy) ||
            fallbackHandle;
          return `${window.location.origin}/${handle}/status/${rawId}`;
        }
      }

      // Remember quoted_status_id_str as fallback if found on outer tweet object
      if (
        !fallbackQuoteId &&
        typeof val.quoted_status_id_str === "string" &&
        SNOWFLAKE_RE.test(val.quoted_status_id_str) &&
        val.quoted_status_id_str !== outerId
      ) {
        fallbackQuoteId = val.quoted_status_id_str;
      }

      if (depth >= 5) continue;

      // Prioritize tweet-related keys
      const keys = Object.keys(val);
      for (const k of keys) {
        if (
          k === "children" ||
          k === "_owner" ||
          k === "ref" ||
          k === "style" ||
          k.startsWith("__")
        ) {
          continue;
        }
        let child;
        try {
          child = val[k];
        } catch (_) {
          continue;
        }
        if (child && (typeof child === "object" || typeof child === "string")) {
          queue.push({ val: child, depth: depth + 1 });
        }
      }
    }

    if (fallbackQuoteId) {
      return `${window.location.origin}/${fallbackHandle}/status/${fallbackQuoteId}`;
    }
    return null;
  }

  function resolveQuoteUrl(el, outerId) {
    const startFiber = getReactFiber(el);
    if (!startFiber) return null;

    const fallbackHandle = extractHandleFromDom(el);
    let fiber = startFiber;
    let hops = 0;

    while (fiber && hops < 28) {
      const found = searchPropsForQuote(
        fiber.memoizedProps,
        outerId,
        fallbackHandle
      );
      if (found) return found;

      // Stop once we pass the enclosing tweet <article>
      if (
        fiber.stateNode instanceof Element &&
        fiber.stateNode.tagName === "ARTICLE"
      ) {
        break;
      }

      fiber = fiber.return;
      hops++;
    }

    return null;
  }

  document.addEventListener("xsv:resolve-quote", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const outerId = target.dataset.xsvOuterId || "";
    const resolved = resolveQuoteUrl(target, outerId);
    if (resolved) {
      target.dataset.xsvQuoteUrl = resolved;
    }
  });
})();
