
const timeButtons = document.querySelectorAll(".time-grid button[data-time]");
const findMatchButton = document.getElementById("findMatch");
const customTimeButton = document.getElementById("customTime");
const matchStatus = document.getElementById("matchStatus");

let selectedTime = null;
let socket = null;

function setStatus(message) {
  if (matchStatus) {
    matchStatus.textContent = message;
  }
}

timeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    timeButtons.forEach((item) => item.classList.remove("selected"));

    button.classList.add("selected");
    selectedTime = button.dataset.time;

    setStatus(`زمان انتخاب‌شده: ${selectedTime}`);
  });
});

customTimeButton?.addEventListener("click", () => {
  const minutes = prompt("زمان شروع بازی به دقیقه را وارد کن:");
  if (minutes === null) return;

  const increment = prompt("زمان اضافه برای هر حرکت به ثانیه را وارد کن:");
  if (increment === null) return;

  const m = Number(minutes);
  const inc = Number(increment);

  if (
    !Number.isInteger(m) ||
    !Number.isInteger(inc) ||
    m < 1 ||
    m > 180 ||
    inc < 0 ||
    inc > 120
  ) {
    alert("زمان واردشده معتبر نیست.");
    return;
  }

  timeButtons.forEach((item) => item.classList.remove("selected"));
  selectedTime = `${m}+${inc}`;

  customTimeButton.classList.add("selected");
  setStatus(`زمان دلخواه: ${selectedTime}`);
});

findMatchButton?.addEventListener("click", () => {
  if (!selectedTime) {
    setStatus("ابتدا زمان مسابقه را انتخاب کن.");
    return;
  }

  if (typeof io !== "function") {
    setStatus("اتصال بازی در دسترس نیست. صفحه را دوباره بارگذاری کن.");
    return;
  }

  if (socket) {
    socket.disconnect();
  }

  findMatchButton.disabled = true;
  setStatus("در حال اتصال به سرور...");

  socket = io({
    reconnection: true,
    reconnectionAttempts: 5,
    timeout: 10000
  });

  socket.on("connect", () => {
    setStatus("در صف انتظار حریف هستی...");

    socket.emit("match:find", {
      timeControl: selectedTime
    });
  });

  socket.on("game:started", (game) => {
    setStatus("حریف پیدا شد! در حال ورود به مسابقه...");

    sessionStorage.setItem("currentGame", JSON.stringify(game));

    window.location.href = `/game.html?id=${encodeURIComponent(game.id)}`;
  });

  socket.on("match:waiting", () => {
    setStatus("منتظر بازیکن دیگری هستیم...");
  });

  socket.on("match:error", (data) => {
    setStatus(data?.message || "خطا در پیدا کردن حریف.");
    findMatchButton.disabled = false;
  });

  socket.on("disconnect", () => {
    setStatus("اتصال قطع شد. دوباره تلاش کن.");
    findMatchButton.disabled = false;
  });

  socket.on("connect_error", () => {
    setStatus("اتصال به سرور برقرار نشد.");
    findMatchButton.disabled = false;
  });
});
