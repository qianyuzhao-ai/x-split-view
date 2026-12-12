(() => {
  "use strict";

  const DEFAULT_SETTINGS = {
    enabled: true,
    timelineWidth: 600,
    detailMaxWidth: 760,
    pauseTimelineVideo: true,
  };

  const enabledEl = document.getElementById("enabled");
  const timelineWidthEl = document.getElementById("timelineWidth");
  const timelineWidthValueEl = document.getElementById("timelineWidthValue");
  const pauseTimelineVideoEl = document.getElementById("pauseTimelineVideo");
  const detailButtons = Array.from(
    document.querySelectorAll("#detailMaxWidthGroup button")
  );
  const resetBtn = document.getElementById("resetBtn");

  function render(s) {
    enabledEl.checked = Boolean(s.enabled);
    timelineWidthEl.value = String(s.timelineWidth);
    timelineWidthValueEl.textContent = `${s.timelineWidth}px`;
    pauseTimelineVideoEl.checked = Boolean(s.pauseTimelineVideo);

    detailButtons.forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.value) === Number(s.detailMaxWidth));
    });
  }

  function save(partial) {
    chrome.storage.local.set(partial);
  }

  chrome.storage.local.get(DEFAULT_SETTINGS, (res) => {
    render({ ...DEFAULT_SETTINGS, ...res });
  });

  enabledEl.addEventListener("change", () => {
    save({ enabled: enabledEl.checked });
  });

  timelineWidthEl.addEventListener("input", () => {
    const val = Number(timelineWidthEl.value);
    timelineWidthValueEl.textContent = `${val}px`;
    save({ timelineWidth: val });
  });

  pauseTimelineVideoEl.addEventListener("change", () => {
    save({ pauseTimelineVideo: pauseTimelineVideoEl.checked });
  });

  detailButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = Number(btn.dataset.value);
      detailButtons.forEach((b) => b.classList.toggle("active", b === btn));
      save({ detailMaxWidth: val });
    });
  });

  resetBtn.addEventListener("click", () => {
    save(DEFAULT_SETTINGS);
    render(DEFAULT_SETTINGS);
  });
})();
