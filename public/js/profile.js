"use strict";

(() => {
  const $ = id => document.getElementById(id);

  const elements = {
    name: $("playerName"),
    id: $("playerId"),
    memberSince: $("memberSince"),
    puzzle: $("puzzleRating"),
    bullet: $("bulletRating"),
    blitz: $("blitzRating"),
    rapid: $("rapidRating"),
    classical: $("classicalRating"),
    total: $("totalGames"),
    wins: $("wins"),
    losses: $("losses"),
    draws: $("draws"),
    daily: $("dailyPerformance"),
    chart: $("ratingChart"),
    chartStatus: $("chartStatus"),
    searchForm: $("playerSearchForm"),
    searchInput: $("playerSearchInput")
  };

  function setText(element, value) {
    if (element) element.textContent = value ?? "—";
  }

  function showMessage(message) {
    if (elements.daily) {
      elements.daily.textContent = message;
    }
  }

  function renderRatings(ratings = {}) {
    setText(elements.puzzle, ratings.puzzle ?? 1000);
    setText(elements.bullet, ratings.bullet ?? 1000);
    setText(elements.blitz, ratings.blitz ?? 1000);
    setText(elements.rapid, ratings.rapid ?? 1000);
    setText(elements.classical, ratings.classical ?? 1000);
  }

  function renderStats(stats = {}) {
    setText(elements.total, stats.totalGames ?? 0);
    setText(elements.wins, stats.wins ?? 0);
    setText(elements.losses, stats.losses ?? 0);
    setText(elements.draws, stats.draws ?? 0);
  }

  function renderDailyPerformance(days = []) {
    if (!elements.daily) return;

    elements.daily.innerHTML = "";

    if (!Array.isArray(days) || days.length === 0) {
      showMessage("هنوز آمار روزانه‌ای ثبت نشده است.");
      return;
    }

    const table = document.createElement("table");
    table.style.width = "100%";
    table.style.borderCollapse = "collapse";

    const header = document.createElement("tr");

    ["تاریخ", "بازی‌ها", "برد", "باخت", "تغییر ریتینگ"]
      .forEach(label => {
        const th = document.createElement("th");
        th.textContent = label;
        th.style.padding = "10px";
        th.style.borderBottom = "1px solid var(--border)";
        header.appendChild(th);
      });

    table.appendChild(header);

    days.forEach(day => {
      const row = document.createElement("tr");

      const values = [
        day.date ?? "—",
        day.games ?? 0,
        day.wins ?? 0,
        day.losses ?? 0,
        day.ratingChange ?? 0
      ];

      values.forEach(value => {
        const cell = document.createElement("td");
        cell.textContent = String(value);
        cell.style.padding = "10px";
        cell.style.textAlign = "center";
        cell.style.borderBottom = "1px solid var(--border)";
        row.appendChild(cell);
      });

      table.appendChild(row);
    });

    elements.daily.appendChild(table);
  }

  function drawRatingChart(points = []) {
    const canvas = elements.chart;

    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    const width = canvas.clientWidth || 600;
    const height = 230;
    const ratio = window.devicePixelRatio || 1;

    canvas.width = width * ratio;
    canvas.height = height * ratio;

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!Array.isArray(points) || points.length < 2) {
      setText(
        elements.chartStatus,
        "برای رسم نمودار، حداقل دو رکورد ریتینگ لازم است."
      );
      return;
    }

    const values = points.map(point => Number(point.rating));

    if (values.some(value => !Number.isFinite(value))) {
      setText(elements.chartStatus, "داده‌های نمودار معتبر نیستند.");
      return;
    }

    const padding = {
      left: 45,
      right: 15,
      top: 15,
      bottom: 30
    };

    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = Math.max(1, max - min);

    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;

    ctx.font = "12px sans-serif";
    ctx.fillStyle = "currentColor";
    ctx.strokeStyle = "rgba(128,128,128,0.3)";
    ctx.lineWidth = 1;

    for (let i = 0; i <= 4; i++) {
      const y = padding.top + (chartHeight / 4) * i;

      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(width - padding.right, y);
      ctx.stroke();

      const value = Math.round(max - (range / 4) * i);
      ctx.fillText(String(value), 3, y + 4);
    }

    const coordinates = values.map((value, index) => ({
      x: padding.left +
        (index / (values.length - 1)) * chartWidth,
      y: padding.top +
        ((max - value) / range) * chartHeight
    }));

    ctx.beginPath();

    coordinates.forEach((point, index) => {
      if (index === 0) {
        ctx.moveTo(point.x, point.y);
      } else {
        ctx.lineTo(point.x, point.y);
      }
    });

    ctx.strokeStyle = "#4caf80";
    ctx.lineWidth = 3;
    ctx.stroke();

    coordinates.forEach(point => {
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = "#4caf80";
      ctx.fill();
    });

    setText(
      elements.chartStatus,
      `آخرین ریتینگ ثبت‌شده: ${values[values.length - 1]}`
    );
  }

  async function loadProfile(playerId) {
    if (!playerId) {
      showMessage("آیدی بازیکن مشخص نشده است.");
      return;
    }

    showMessage("در حال دریافت اطلاعات بازیکن...");

    try {
      const response = await fetch(
        `/api/profile/${encodeURIComponent(playerId)}`
      );

      if (!response.ok) {
        throw new Error(
          response.status === 404
            ? "بازیکن پیدا نشد."
            : "دریافت اطلاعات ناموفق بود."
        );
      }

      const data = await response.json();

      setText(elements.name, data.name || "بازیکن شطرنج");
      setText(elements.id, "@" + (data.username || playerId));
      setText(
        elements.memberSince,
        data.createdAt
          ? "عضویت از " + new Date(data.createdAt).toLocaleDateString("fa-IR")
          : "عضویت در سایت"
      );

      renderRatings(data.ratings);
      renderStats(data.stats);
      renderDailyPerformance(data.dailyPerformance);
      drawRatingChart(data.ratingHistory || []);

    } catch (error) {
      console.error("Profile error:", error);
      showMessage(error.message || "خطا در دریافت پروفایل.");
      setText(elements.chartStatus, "اطلاعات نمودار در دسترس نیست.");
    }
  }

  if (elements.searchForm) {
    elements.searchForm.addEventListener("submit", event => {
      event.preventDefault();

      const playerId = elements.searchInput.value.trim();

      if (!playerId) {
        elements.searchInput.focus();
        return;
      }

      location.href =
        "/profile.html?id=" + encodeURIComponent(playerId);
    });
  }

  const params = new URLSearchParams(location.search);
  const playerId = params.get("id") || "me";

  if (elements.searchInput && playerId !== "me") {
    elements.searchInput.value = playerId;
  }

  loadProfile(playerId);

  window.addEventListener("resize", () => {
    // نمودار با داده‌های جدید در بارگذاری بعدی رسم می‌شود.
  });
})();
