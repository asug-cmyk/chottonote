(function () {
  // Article paths come in two shapes:
  //   /articles/<slug>.html                 comparison and explainer articles
  //   /articles/<slug>/<product>.html       per-product detail pages (77 of them)
  // The detail pages used to miss this pattern entirely, so every click on them
  // reported `article` as the raw pathname (and internal_cta_click never fired
  // for the comparison -> detail hop at all). They now report
  // "<slug>/<product>", which keeps the parent slug readable as a prefix in GA4
  // while staying a distinct article ID.
  // The /en/ prefix has to survive into the event, or a JA page and its EN
  // translation report the same slug and their clicks merge in GA4. Japanese
  // pages keep returning the bare slug, so the existing series stays comparable.
  var ARTICLE_PATH = /^\/(en\/)?articles\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?\.html$/i;

  function articleSlugFromPath(pathname) {
    var m = pathname.match(ARTICLE_PATH);
    if (!m) return null;
    return (m[1] ? "en/" : "") + m[2] + (m[3] ? "/" + m[3] : "");
  }

  function getArticleSlug() {
    return articleSlugFromPath(window.location.pathname) || window.location.pathname;
  }

  // A8.net links (FLEXISPOT, SwitchBot, Somresta, Frecious, Onamae Server "公式サイトで見る").
  // The HTML holds the merchant's own URL; the A8 link manager (a8linkmgr.js)
  // rewrites it to px.a8.net at run time. Count both forms as store "a8": the
  // rewritten *.a8.net URL, or the original URL when its domain is on the A8
  // programme list below. Any other official domain is not counted (as before).
  var A8_MERCHANT_DOMAINS = [
    "flexispot.jp", "www.switchbot.jp", "somresta.jp",
    "www.frecious.jp", "every.frecious.jp", "www.onamae-server.com"
  ];

  function isA8Host(host) {
    return host === "a8.net" || host.slice(-7) === ".a8.net" || A8_MERCHANT_DOMAINS.indexOf(host) !== -1;
  }

  function getStore(link) {
    if (link.classList.contains("cta-rakuten") || link.classList.contains("rk-rakuten")) return "rakuten";
    try {
      if (isA8Host(new URL(link.href, window.location.href).hostname)) return "a8";
    } catch (err) {
      /* fall through to the default */
    }
    return "amazon";
  }

  // Where on the page the button sat. Checked most specific first, because the
  // containers nest (a card inside a table cell must report the card).
  //   quick-pick   top-of-page pick box          (.quick-pick / .rk-pick)
  //   product-card the per-product card          (.product-card / .rk-card)
  //   table        inside the comparison table    (a <td> — the buttons sit in
  //                the cells, so there is no separate "below the table" slot)
  //   final-cta    the closing block             (.final-cta)
  //   detail-hero  the buy block at the top of a per-product detail page
  //                (.rk-cta-block). It lives in the 77 detail pages' own HTML,
  //                and also appears at runtime on a comparison page once
  //                ranking.js fetches a detail page into its modal overlay
  //                (assets/ranking.js: .rk-detail -> div.article-body.rk-wrap).
  function getCtaPosition(link) {
    if (link.closest(".quick-answer")) return "quick-answer";
    if (link.closest(".product-card") || link.closest(".rk-card")) return "product-card";
    if (link.closest(".quick-pick") || link.closest(".rk-pick")) return "quick-pick";
    if (link.closest(".final-cta")) return "final-cta";
    if (link.closest(".rk-cta-block")) return "detail-hero";
    if (link.closest("td")) return "table";
    return "other";
  }

  function getProductName(link) {
    var card = link.closest(".product-card, .rk-card, .rk-pick");
    if (card) {
      var cardName = card.querySelector(".product-name, h2, h3");
      if (cardName) return cardName.textContent.trim();
    }
    var row = link.closest("tr");
    if (row) {
      // Score table (.rk-table): maker is a span, the model name is the link.
      var rkName = row.querySelector(".rk-name");
      if (rkName) {
        var maker = rkName.querySelector(".rk-maker");
        var model = rkName.querySelector("a");
        var rkText = ((maker ? maker.textContent : "") + " " + (model ? model.textContent : "")).trim();
        if (rkText) return rkText;
      }
      var rowLink = row.querySelector('td a[href^="#product-"]');
      if (rowLink) return rowLink.textContent.trim();
    }
    // Per-product detail page: there is no card or table row, just the hero
    // block, whose image alt is the exact product name ("Lepro PR310005-DWW").
    // Look for the hero inside the same .rk-wrap as the clicked button, not in
    // the whole document: on a comparison page ranking.js injects a detail page
    // into an overlay wrapped in div.article-body.rk-wrap, so an unscoped lookup
    // would break the moment a listing page gained a .rk-hero of its own.
    var detailBlock = link.closest(".rk-cta-block");
    if (detailBlock) {
      var heroScope = detailBlock.closest(".rk-wrap") || document;
      var hero = heroScope.querySelector(".rk-hero img[alt]");
      var heroName = hero ? (hero.getAttribute("alt") || "").trim() : "";
      if (heroName) return heroName;
    }
    var quickAnswerCard = link.closest(".feature-card");
    if (quickAnswerCard) {
      var quickAnswerLink = quickAnswerCard.querySelector("h3 a");
      if (quickAnswerLink) return quickAnswerLink.textContent.trim();
    }
    var firstProductName = document.querySelector(".product-card .product-name");
    if (firstProductName) return firstProductName.textContent.trim();
    return "";
  }

  // Buy buttons come in two markups: the older .cta-link buttons and the newer
  // .rk-btn buttons (most articles today), whose links go through the Moshimo
  // affiliate redirect. Both are merchant clicks. Before .rk-btn was recognised
  // here, clicks on those buttons were not counted at all.
  var BUY_BUTTON = ".cta-link, .rk-btn";

  // .cta-link is also used for in-site buttons that route a reader from an
  // explainer into a comparison article. Those are navigation, not affiliate
  // clicks, and counting them inflates affiliate_click with internal traffic.
  // Fire only for links that actually leave for a merchant.
  var MERCHANT_HOSTS = ["www.amazon.co.jp", "amazon.co.jp", "hb.afl.rakuten.co.jp", "af.moshimo.com"];

  function isMerchantLink(link) {
    try {
      var host = new URL(link.href, window.location.href).hostname;
      return MERCHANT_HOSTS.indexOf(host) !== -1 || isA8Host(host);
    } catch (err) {
      return false;
    }
  }

  // Studio devices (the owner's, and the browsers the chats use to check the live
  // site) mark themselves once by opening any page with ?internal=1; ?internal=0
  // clears it. A marked browser sends no click events, so affiliate_click and
  // internal_cta_click count readers only. The flag lives in this browser's
  // localStorage; nothing is sent anywhere and no identifier is created.
  var INTERNAL_KEY = "cn_internal";

  function isInternalVisitor() {
    try {
      var q = new URLSearchParams(window.location.search).get("internal");
      if (q === "1") window.localStorage.setItem(INTERNAL_KEY, "1");
      else if (q === "0") window.localStorage.removeItem(INTERNAL_KEY);
      return window.localStorage.getItem(INTERNAL_KEY) === "1";
    } catch (err) {
      return false;
    }
  }

  var internalVisitor = isInternalVisitor();

  document.addEventListener("click", function (e) {
    if (internalVisitor) return;
    var link = e.target.closest(BUY_BUTTON);
    if (!link) return;
    if (!isMerchantLink(link)) return;
    if (typeof window.gtag !== "function") return;

    try {
      window.gtag("event", "affiliate_click", {
        article: getArticleSlug(),
        product: getProductName(link),
        store: getStore(link),
        cta_position: getCtaPosition(link)
      });
    } catch (err) {
      /* analytics must never block navigation to the affiliate link */
    }
  });

  // internal_cta_click: a reader moving from one article to another (explainer
  // -> comparison, comparison -> related). Deliberately a separate event from
  // affiliate_click so the affiliate count stays purely merchant clicks.
  // Only fixed values are sent: article slugs and a position label, never text.
  // Both slugs come from articleSlugFromPath above, so the comparison -> detail
  // hop (the site's main internal path) is now counted in both directions.
  function getInternalPosition(link) {
    if (link.closest(".related-articles")) return "related";
    if (link.classList.contains("cta-link")) return "button";
    var pos = getCtaPosition(link);
    return pos === "other" ? "body" : pos;
  }

  document.addEventListener("click", function (e) {
    if (internalVisitor) return;
    var link = e.target.closest("a[href]");
    if (!link) return;
    // Only links inside the article body: skips header, language switch,
    // breadcrumbs and footer, which are site navigation rather than a funnel.
    if (!link.closest("article")) return;
    if (link.closest("header, nav, footer")) return;
    if (typeof window.gtag !== "function") return;

    try {
      var url = new URL(link.href, window.location.href);
      if (url.hostname !== window.location.hostname) return;
      var to = articleSlugFromPath(url.pathname);
      var from = articleSlugFromPath(window.location.pathname);
      if (!to || !from || to === from) return;
      window.gtag("event", "internal_cta_click", {
        from: from,
        to: to,
        cta_position: getInternalPosition(link)
      });
    } catch (err) {
      /* analytics must never block navigation */
    }
  });
})();
