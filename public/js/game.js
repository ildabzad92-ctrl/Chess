"use strict";

(() => {
  const boardElement = document.getElementById("chessBoard");
  const statusElement = document.getElementById("gameStatus");
  const gameIdElement = document.getElementById("gameId");
  const moveHistoryElement = document.getElementById("moveHistory");

  const myClockElement = document.getElementById("myClock");
  const opponentClockElement = document.getElementById("opponentClock");

  const resignButton = document.getElementById("resignButton");
  const drawButton = document.getElementById("drawButton");
  const backButton = document.getElementById("backButton");

  if (!boardElement) return;

  if (typeof Chess === "undefined") {
    statusElement.textContent =
      "موتور شطرنج بارگذاری نشد. صفحه را دوباره بارگذاری کن.";
    return;
  }

  const params = new URLSearchParams(location.search);
  const gameId =
    params.get("id") || sessionStorage.getItem("currentGame");

  if (!gameId) {
    statusElement.textContent = "شناسه مسابقه پیدا نشد.";
    return;
  }

  gameIdElement.textContent = gameId;

  const chess = new Chess();
  const socket = io();

  let myColor = null;
  let selectedSquare = null;
  let legalMoves = [];
  let gameFinished = false;
  let latestState = null;

  const files = ["a", "b", "c", "d", "e", "f", "g", "h"];

  const pieces = {
    wk: "♔",
    wq: "♕",
    wr: "♖",
    wb: "♗",
    wn: "♘",
    wp: "♙",
    bk: "♚",
    bq: "♛",
    br: "♜",
    bb: "♝",
    bn: "♞",
    bp: "♟"
  };

  function setStatus(message) {
    statusElement.textContent = message;
  }

  function formatTime(milliseconds) {
    const totalSeconds = Math.max(
      0,
      Math.ceil(milliseconds / 1000)
    );

    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    return (
      String(minutes).padStart(2, "0") +
      ":" +
      String(seconds).padStart(2, "0")
    );
  }

  function updateClocks(clocks) {
    if (!clocks) return;

    const mine = myColor || "white";
    const opponent = mine === "white" ? "black" : "white";

    myClockElement.textContent = formatTime(clocks[mine]);
    opponentClockElement.textContent =
      formatTime(clocks[opponent]);
  }

  function updateNames() {
    const myName = document.getElementById("myName");
    const opponentName = document.getElementById("opponentName");

    if (!myName || !opponentName) return;

    myName.textContent =
      myColor === "black" ? "شما - سیاه" : "شما - سفید";

    opponentName.textContent =
      myColor === "black" ? "حریف - سفید" : "حریف - سیاه";
  }

  function renderBoard() {
    boardElement.innerHTML = "";

    const board = chess.board();

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const actualRow = myColor === "black" ? 7 - row : row;
        const actualCol = myColor === "black" ? 7 - col : col;

        const squareName =
          files[actualCol] + (8 - actualRow);

        const piece = board[actualRow][actualCol];

        const square = document.createElement("button");

        square.type = "button";
        square.className =
          "square " +
          ((row + col) % 2 === 0
            ? "light-square"
            : "dark-square");

        square.dataset.square = squareName;
        square.setAttribute(
          "aria-label",
          "خانه " + squareName
        );

        if (piece) {
          const key = piece.color + piece.type;
          square.textContent = pieces[key] || "";
          square.classList.add(
            piece.color === "w" ? "white-piece" : "black-piece"
          );
        }

        if (selectedSquare === squareName) {
          square.classList.add("selected-square");
        }

        if (
          legalMoves.some(move => move.to === squareName)
        ) {
          square.classList.add("legal-square");
        }

        square.addEventListener("click", () => {
          handleSquareClick(squareName);
        });

        boardElement.appendChild(square);
      }
    }
  }

  function renderHistory() {
    const history = chess.history();

    moveHistoryElement.innerHTML = "";

    for (let i = 0; i < history.length; i += 2) {
      const row = document.createElement("div");
      row.className = "move-row";

      const number = document.createElement("strong");
      number.textContent = (Math.floor(i / 2) + 1) + ".";

      const whiteMove = document.createElement("span");
      whiteMove.textContent = history[i] || "";

      const blackMove = document.createElement("span");
      blackMove.textContent = history[i + 1] || "";

      row.append(number, whiteMove, blackMove);
      moveHistoryElement.appendChild(row);
    }
  }

  function updateStatus() {
    if (gameFinished) return;

    if (chess.isCheckmate()) {
      setStatus("کیش‌ومات!");
    } else if (chess.isDraw()) {
      setStatus("بازی مساوی شد.");
    } else if (chess.isCheck()) {
      setStatus("کیش!");
    } else {
      const turn =
        chess.turn() === "w" ? "سفید" : "سیاه";

      const myTurn =
        (myColor === "white" && chess.turn() === "w") ||
        (myColor === "black" && chess.turn() === "b");

      setStatus(
        myTurn
          ? "نوبت حرکت شما (" + turn + ")"
          : "نوبت حرکت حریف (" + turn + ")"
      );
    }
  }

  function isMyTurn() {
    if (!myColor || gameFinished) return false;

    return (
      (myColor === "white" && chess.turn() === "w") ||
      (myColor === "black" && chess.turn() === "b")
    );
  }

  function handleSquareClick(square) {
    if (!isMyTurn()) {
      setStatus("الان نوبت شما نیست.");
      return;
    }

    const piece = chess.get(square);

    if (selectedSquare) {
      const possibleMove = legalMoves.find(
        move => move.to === square
      );

      if (possibleMove) {
        makeMove(selectedSquare, square);
        return;
      }

      if (
        piece &&
        piece.color === (myColor === "white" ? "w" : "b")
      ) {
        selectSquare(square);
        return;
      }

      selectedSquare = null;
      legalMoves = [];
      renderBoard();
      return;
    }

    if (
      piece &&
      piece.color === (myColor === "white" ? "w" : "b")
    ) {
      selectSquare(square);
    }
  }

  function selectSquare(square) {
    selectedSquare = square;

    legalMoves = chess.moves({
      square,
      verbose: true
    });

    renderBoard();
  }

  function makeMove(from, to) {
    const movingPiece = chess.get(from);

    let promotion = "q";

    if (
      movingPiece &&
      movingPiece.type === "p" &&
      (to.endsWith("8") || to.endsWith("1"))
    ) {
      const answer = prompt(
        "ارتقای سرباز: q وزیر، r رخ، b فیل، n اسب",
        "q"
      );

      const choice = String(answer || "q").toLowerCase();

      promotion = ["q", "r", "b", "n"].includes(choice)
        ? choice
        : "q";
    }

    socket.emit("game:move", {
      gameId,
      from,
      to,
      promotion
    });

    selectedSquare = null;
    legalMoves = [];

    setStatus("حرکت ارسال شد؛ منتظر تأیید سرور...");
    renderBoard();
  }

  function applyState(state) {
    if (!state || !state.fen) return;

    latestState = state;

    try {
      chess.load(state.fen);
    } catch (error) {
      console.error("Invalid game position:", error);
      setStatus("دریافت وضعیت بازی با مشکل روبه‌رو شد.");
      return;
    }

    updateClocks(state.clocks);
    renderBoard();
    renderHistory();
    updateStatus();
  }

  function finishGame(data) {
    gameFinished = true;

    const result = data.result || "";

    let message = "بازی به پایان رسید.";

    if (result === "1-0") {
      message = myColor === "white"
        ? "تبریک! شما برنده شدید."
        : "حریف برنده شد.";
    } else if (result === "0-1") {
      message = myColor === "black"
        ? "تبریک! شما برنده شدید."
        : "حریف برنده شد.";
    } else if (result === "1/2-1/2") {
      message = "بازی مساوی شد.";
    }

    if (data.reason === "timeout") {
      message += " نتیجه با اتمام زمان مشخص شد.";
    } else if (data.reason === "resignation") {
      message += " بازی با تسلیم شدن پایان یافت.";
    } else if (data.reason === "checkmate") {
      message += " بازی با کیش‌ومات پایان یافت.";
    }

    setStatus(message);

    resignButton.disabled = true;
    drawButton.disabled = true;
  }

  socket.on("connect", () => {
    setStatus("اتصال برقرار شد؛ دریافت وضعیت مسابقه...");
    socket.emit("game:request-state", { gameId });
  });

  socket.on("server:ready", () => {
    socket.emit("game:request-state", { gameId });
  });

  socket.on("game:started", data => {
    if (!data || data.gameId !== gameId) return;

    myColor = data.color;
    updateNames();

    if (data.state) {
      applyState(data.state);
    }
  });

  socket.on("game:state", state => {
    applyState(state);
  });

  socket.on("game:move", data => {
    if (data && data.state) {
      applyState(data.state);
    }
  });

  socket.on("game:finished", data => {
    if (data && data.game) {
      applyState(data.game);
    }

    finishGame(data || {});
  });

  socket.on("game:error", data => {
    setStatus(
      data && data.message
        ? data.message
        : "خطایی در حرکت رخ داد."
    );
  });

  socket.on("player:disconnected", () => {
    setStatus("ارتباط حریف قطع شد.");
  });

  socket.on("disconnect", () => {
    setStatus("ارتباط قطع شد؛ در حال تلاش برای اتصال مجدد...");
  });

  resignButton.addEventListener("click", () => {
    if (gameFinished) return;

    const confirmed = confirm(
      "آیا مطمئنی می‌خواهی تسلیم شوی؟"
    );

    if (!confirmed) return;

    socket.emit("game:resign", { gameId });
  });

  drawButton.addEventListener("click", () => {
    setStatus(
      "درخواست مساوی هنوز در سرور فعال نشده است."
    );
  });

  backButton.addEventListener("click", () => {
    location.href = "/";
  });

  renderBoard();
  setStatus("در حال اتصال به سرور مسابقه...");
})();
