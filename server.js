
"use strict";

const express = require("express");
const http = require("http");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const fsp = require("fs/promises");
const crypto = require("crypto");
const { Server } = require("socket.io");
const { Chess } = require("chess.js");

// ==========================================
// 1. CONFIGURATION
// ==========================================

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");

const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map(x => x.trim())
  : "*";

app.disable("x-powered-by");
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "100kb" }));

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"]
  },
  pingInterval: 25000,
  pingTimeout: 20000
});

// ==========================================
// 2. JSON STORAGE
// ==========================================

const files = {
  users: "users.json",
  games: "games.json",
  ratings: "ratings.json",
  puzzles: "puzzles.json",
  puzzleStats: "puzzle-stats.json",
  friendships: "friendships.json",
  notifications: "notifications.json",
  dailyStats: "daily-stats.json",
  openings: "openings.json",
  settings: "settings.json"
};

const defaults = {
  users: [],
  games: [],
  ratings: [],
  puzzles: [],
  puzzleStats: [],
  friendships: [],
  notifications: [],
  dailyStats: [],
  openings: [],
  settings: []
};

const storageLocks = new Map();

async function initializeStorage() {
  await fsp.mkdir(DATA_DIR, { recursive: true });

  for (const [name, filename] of Object.entries(files)) {
    const file = path.join(DATA_DIR, filename);

    try {
      await fsp.access(file);
    } catch {
      await fsp.writeFile(
        file,
        JSON.stringify(defaults[name], null, 2),
        "utf8"
      );
    }
  }
}

async function readData(name) {
  if (!files[name]) throw new Error("Unknown storage file");

  const file = path.join(DATA_DIR, files[name]);
  const content = await fsp.readFile(file, "utf8");

  return JSON.parse(content);
}

async function writeData(name, data) {
  if (!files[name]) throw new Error("Unknown storage file");

  const previous = storageLocks.get(name) || Promise.resolve();

  const operation = previous.then(async () => {
    const file = path.join(DATA_DIR, files[name]);
    const temp = file + "." + crypto.randomUUID() + ".tmp";

    await fsp.writeFile(
      temp,
      JSON.stringify(data, null, 2),
      "utf8"
    );

    await fsp.rename(temp, file);
  });

  storageLocks.set(name, operation.catch(() => {}));

  return operation;
}

// ==========================================
// 3. GENERAL HELPERS
// ==========================================

function makeId() {
  return crypto.randomUUID();
}

function validTime(value) {
  if (typeof value !== "string") return null;

  const match = value.match(/^(\d{1,3})\+(\d{1,3})$/);

  if (!match) return null;

  const minutes = Number(match[1]);
  const increment = Number(match[2]);

  if (minutes < 1 || minutes > 180) return null;
  if (increment > 120) return null;

  return {
    minutes,
    increment,
    baseMs: minutes * 60 * 1000,
    incrementMs: increment * 1000,
    key: `${minutes}+${increment}`
  };
}

function publicGame(game) {
  return {
    id: game.id,
    fen: game.chess.fen(),
    moves: game.chess.history(),
    players: game.players,
    clocks: game.clocks,
    timeControl: game.timeControl,
    status: game.status,
    result: game.result
  };
}

function emitGame(game) {
  io.to(game.id).emit("game:state", publicGame(game));
}

function finishGame(game, result, reason) {
  if (game.status !== "playing") return;

  game.status = "finished";
  game.result = result;
  game.reason = reason;
  game.finishedAt = new Date().toISOString();

  io.to(game.id).emit("game:finished", {
    result,
    reason,
    game: publicGame(game)
  });

  saveFinishedGame(game).catch(console.error);

  gameIntervals.delete(game.id);
}

async function saveFinishedGame(game) {
  const games = await readData("games");

  games.push({
    id: game.id,
    players: game.players,
    timeControl: game.timeControl,
    moves: game.chess.history(),
    pgn: game.chess.pgn(),
    result: game.result,
    reason: game.reason,
    finishedAt: game.finishedAt
  });

  await writeData("games", games);
}

// ==========================================
// 4. GAME MANAGEMENT
// ==========================================

const games = new Map();
const gameIntervals = new Map();
const matchmakingQueue = new Map();
const challenges = new Map();
const connectedPlayers = new Map();

function startGame(playerA, playerB, control) {
  const id = makeId();

  const game = {
    id,
    chess: new Chess(),
    players: {
      white: playerA,
      black: playerB
    },
    clocks: {
      white: control.baseMs,
      black: control.baseMs
    },
    timeControl: control.key,
    incrementMs: control.incrementMs,
    lastMoveAt: Date.now(),
    status: "playing",
    result: null,
    reason: null
  };

  games.set(id, game);

  for (const player of [playerA, playerB]) {
    const socket = io.sockets.sockets.get(player.socketId);

    if (socket) {
      socket.join(id);
      socket.emit("game:started", {
        gameId: id,
        color: playerA.socketId === player.socketId ? "white" : "black",
        state: publicGame(game)
      });
    }
  }

  const interval = setInterval(() => {
    if (game.status !== "playing") {
      clearInterval(interval);
      return;
    }

    const now = Date.now();
    const color = game.chess.turn() === "w" ? "white" : "black";
    const elapsed = now - game.lastMoveAt;

    game.clocks[color] = Math.max(
      0,
      game.clocks[color] - elapsed
    );

    game.lastMoveAt = now;

    if (game.clocks[color] <= 0) {
      const winner = color === "white" ? "black" : "white";
      finishGame(game, winner === "white" ? "1-0" : "0-1", "timeout");
      return;
    }

    emitGame(game);
  }, 1000);

  gameIntervals.set(id, interval);

  return game;
}

// ==========================================
// 5. MATCHMAKING
// ==========================================

function removeFromQueue(socketId) {
  for (const [key, queue] of matchmakingQueue) {
    const filtered = queue.filter(p => p.socketId !== socketId);

    if (filtered.length) {
      matchmakingQueue.set(key, filtered);
    } else {
      matchmakingQueue.delete(key);
    }
  }
}

function joinMatchmaking(socket, timeValue) {
  const control = validTime(timeValue);

  if (!control) {
    socket.emit("matchmaking:error", {
      message: "Invalid time control"
    });
    return;
  }

  removeFromQueue(socket.id);

  const queue = matchmakingQueue.get(control.key) || [];

  const opponentIndex = queue.findIndex(
    p => p.socketId !== socket.id
  );

  const player = {
    socketId: socket.id,
    playerId: socket.data.playerId || socket.id
  };

  if (opponentIndex >= 0) {
    const opponent = queue.splice(opponentIndex, 1)[0];

    matchmakingQueue.set(control.key, queue);

    const game = startGame(
      opponent,
      player,
      control
    );

    socket.emit("matchmaking:found", {
      gameId: game.id
    });
  } else {
    queue.push(player);
    matchmakingQueue.set(control.key, queue);

    socket.emit("matchmaking:waiting", {
      timeControl: control.key,
      message: "Waiting for an opponent..."
    });
  }
}

// ==========================================
// 6. SOCKET.IO
// ==========================================

io.on("connection", socket => {
  console.log("Player connected:", socket.id);

  socket.data.playerId = socket.id;

  connectedPlayers.set(socket.id, {
    socketId: socket.id,
    connectedAt: Date.now()
  });

  socket.emit("server:ready", {
    status: "online",
    message: "Welcome to Chess Platform"
  });

  // Online player count
  io.emit("players:online", connectedPlayers.size);

  // Join matchmaking
  socket.on("matchmaking:join", data => {
    joinMatchmaking(socket, data?.timeControl);
  });

  // Cancel matchmaking
  socket.on("matchmaking:cancel", () => {
    removeFromQueue(socket.id);

    socket.emit("matchmaking:cancelled");
  });

  // Play a chess move
  socket.on("game:move", data => {
    try {
      const game = games.get(data?.gameId);

      if (!game || game.status !== "playing") {
        return socket.emit("game:error", {
          message: "Game not available"
        });
      }

      const color =
        game.players.white.socketId === socket.id
          ? "white"
          : game.players.black.socketId === socket.id
            ? "black"
            : null;

      if (!color) {
        return socket.emit("game:error", {
          message: "You are not a player in this game"
        });
      }

      const expectedColor =
        game.chess.turn() === "w" ? "white" : "black";

      if (color !== expectedColor) {
        return socket.emit("game:error", {
          message: "Not your turn"
        });
      }

      const now = Date.now();
      const elapsed = now - game.lastMoveAt;

      game.clocks[color] -= elapsed;

      if (game.clocks[color] <= 0) {
        const winner = color === "white" ? "black" : "white";

        finishGame(
          game,
          winner === "white" ? "1-0" : "0-1",
          "timeout"
        );

        return;
      }

      const move = game.chess.move({
        from: data.from,
        to: data.to,
        promotion: data.promotion || "q"
      });

      game.clocks[color] += game.incrementMs;
      game.lastMoveAt = now;

      if (game.chess.isCheckmate()) {
        finishGame(
          game,
          color === "white" ? "1-0" : "0-1",
          "checkmate"
        );
      } else if (game.chess.isDraw()) {
        finishGame(game, "1/2-1/2", "draw");
      } else if (game.chess.isStalemate()) {
        finishGame(game, "1/2-1/2", "stalemate");
      } else if (game.chess.isThreefoldRepetition()) {
        finishGame(game, "1/2-1/2", "repetition");
      }

      io.to(game.id).emit("game:move", {
        move,
        state: publicGame(game)
      });

      emitGame(game);

    } catch (error) {
      socket.emit("game:error", {
        message: "Illegal or invalid chess move"
      });
    }
  });

  // Resign
  socket.on("game:resign", data => {
    const game = games.get(data?.gameId);

    if (!game || game.status !== "playing") return;

    const color =
      game.players.white.socketId === socket.id
        ? "white"
        : game.players.black.socketId === socket.id
          ? "black"
          : null;

    if (!color) return;

    finishGame(
      game,
      color === "white" ? "0-1" : "1-0",
      "resignation"
    );
  });

  // Send private challenge
  socket.on("challenge:send", data => {
    const target = io.sockets.sockets.get(data?.targetSocketId);
    const control = validTime(data?.timeControl);

    if (!target || !control || target.id === socket.id) {
      return socket.emit("challenge:error", {
        message: "Invalid challenge"
      });
    }

    const id = makeId();

    challenges.set(id, {
      id,
      from: socket.id,
      to: target.id,
      timeControl: control.key
    });

    target.emit("challenge:received", {
      id,
      timeControl: control.key
    });

    socket.emit("challenge:sent", { id });
  });

  // Accept private challenge
  socket.on("challenge:accept", data => {
    const challenge = challenges.get(data?.challengeId);

    if (!challenge || challenge.to !== socket.id) return;

    const opponent = io.sockets.sockets.get(challenge.from);

    if (!opponent) {
      challenges.delete(challenge.id);
      return socket.emit("challenge:error", {
        message: "Opponent disconnected"
      });
    }

    const control = validTime(challenge.timeControl);

    if (!control) return;

    challenges.delete(challenge.id);

    const game = startGame(
      {
        socketId: opponent.id,
        playerId: opponent.id
      },
      {
        socketId: socket.id,
        playerId: socket.id
      },
      control
    );

    io.to(game.id).emit("challenge:accepted", {
      gameId: game.id
    });
  });

  // Reject private challenge
  socket.on("challenge:reject", data => {
    const challenge = challenges.get(data?.challengeId);

    if (!challenge || challenge.to !== socket.id) return;

    io.to(challenge.from).emit("challenge:rejected");

    challenges.delete(challenge.id);
  });

  // Request game state
  socket.on("game:request-state", data => {
    const game = games.get(data?.gameId);

    if (!game) return;

    if (
      game.players.white.socketId !== socket.id &&
      game.players.black.socketId !== socket.id
    ) return;

    socket.emit("game:state", publicGame(game));
  });

  // Disconnect
  socket.on("disconnect", () => {
    console.log("Player disconnected:", socket.id);

    removeFromQueue(socket.id);
    connectedPlayers.delete(socket.id);

    for (const [id, challenge] of challenges) {
      if (challenge.from === socket.id || challenge.to === socket.id) {
        challenges.delete(id);
      }
    }

    for (const game of games.values()) {
      if (
        game.status === "playing" &&
        (
          game.players.white.socketId === socket.id ||
          game.players.black.socketId === socket.id
        )
      ) {
        io.to(game.id).emit("player:disconnected", {
          socketId: socket.id
        });
      }
    }

    io.emit("players:online", connectedPlayers.size);
  });
});

// ==========================================
// 7. HTTP API
// ==========================================

// Server status
app.get("/api/health", (req, res) => {
  res.json({
    project: "CHESS PLATFORM",
    status: "online",
    version: "1.0.0",
    database: false,
    storage: "JSON",
    realtime: "Socket.IO",
    onlinePlayers: connectedPlayers.size,
    activeGames: games.size
  });
});

// Public configuration
app.get("/api/config", (req, res) => {
  res.json({
    languages: ["fa", "en", "ar", "tr"],
    timeControls: [
      "1+0",
      "1+20",
      "5+0",
      "10+1",
      "10+10",
      "10+30",
      "15+10",
      "30+0",
      "30+30"
    ],
    initialPuzzleRating: 1000,
    puzzleStormSeconds: 180,
    puzzleRacerSeconds: 60
  });
});

// Online players
app.get("/api/players/online", (req, res) => {
  res.json({
    count: connectedPlayers.size
  });
});

// Public game information
app.get("/api/games/:id", (req, res) => {
  const game = games.get(req.params.id);

  if (!game) {
    return res.status(404).json({
      error: "Game not found"
    });
  }

  res.json(publicGame(game));
});

// Main website
app.get("/", (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

// ==========================================
// 8. ERROR HANDLING
// ==========================================

app.use((req, res) => {
  res.status(404).json({
    error: "Page or API not found"
  });
});

app.use((error, req, res, next) => {
  console.error(error);

  res.status(500).json({
    error: "Internal server error"
  });
});

// ==========================================
// 9. SERVER START
// ==========================================

let shuttingDown = false;

async function startServer() {
  await initializeStorage();

  server.listen(PORT, "0.0.0.0", () => {
    console.log("================================");
    console.log("CHESS PLATFORM");
    console.log("SERVER STATUS: ONLINE");
    console.log("PORT:", PORT);
    console.log("STORAGE: JSON");
    console.log("REALTIME: SOCKET.IO");
    console.log("================================");
  });
}

// ==========================================
// 10. SAFE SHUTDOWN
// ==========================================

function shutdown() {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log("Shutting down server...");

  for (const interval of gameIntervals.values()) {
    clearInterval(interval);
  }

  io.close(() => {
    server.close(() => {
      process.exit(0);
    });
  });

  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

startServer().catch(error => {
  console.error("SERVER START FAILED:", error);
  process.exit(1);
});
