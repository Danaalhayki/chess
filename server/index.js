const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");
const { Chess } = require("chess.js");
const { v4: uuidv4 } = require("uuid");

const PORT = process.env.PORT || 4000;

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

const games = new Map();
const socketToGame = new Map();
const waitingQueue = [];
const presence = new Map();

function broadcastPresence() {
  const users = [...presence.entries()].map(([id, v]) => ({
    name: v.name,
    id: id.slice(0, 8),
  }));
  io.emit("online-users", { users, count: users.length });
}

function removeFromWaitingQueue(socketId) {
  for (let i = waitingQueue.length - 1; i >= 0; i -= 1) {
    if (waitingQueue[i].socketId === socketId) {
      waitingQueue.splice(i, 1);
    }
  }
}

function gamePayload(game, playerSocketId) {
  const isWhite = game.white.socketId === playerSocketId;
  return {
    gameId: game.id,
    fen: game.chess.fen(),
    pgn: game.chess.pgn(),
    turn: game.chess.turn(),
    status: game.status,
    winner: game.winner,
    reason: game.reason,
    myColor: isWhite ? "w" : "b",
    white: game.white.name,
    black: game.black?.name || null,
  };
}

function emitTurnNotification(game) {
  if (game.status !== "active") {
    return;
  }
  const turn = game.chess.turn();
  const target = turn === "w" ? game.white.socketId : game.black?.socketId;
  if (target) {
    io.to(target).emit("your-turn", {
      gameId: game.id,
      message: "It is your turn.",
    });
  }
}

function emitGameState(game) {
  if (!game.black) {
    io.to(game.white.socketId).emit(
      "game-state",
      gamePayload(game, game.white.socketId)
    );
    return;
  }
  io.to(game.white.socketId).emit(
    "game-state",
    gamePayload(game, game.white.socketId)
  );
  io.to(game.black.socketId).emit(
    "game-state",
    gamePayload(game, game.black.socketId)
  );
}

function activateGame(game) {
  game.status = "active";
  emitGameState(game);
  emitTurnNotification(game);
}

function resolveTerminalState(game) {
  if (!game.chess.isGameOver()) {
    return;
  }
  game.status = "finished";
  if (game.chess.isCheckmate()) {
    game.winner = game.chess.turn() === "w" ? "black" : "white";
    game.reason = "checkmate";
  } else if (game.chess.isStalemate()) {
    game.winner = "draw";
    game.reason = "stalemate";
  } else if (game.chess.isDraw()) {
    game.winner = "draw";
    game.reason = "draw";
  } else {
    game.winner = "draw";
    game.reason = "game over";
  }
  emitGameState(game);
  io.to(game.id).emit("game-over", {
    gameId: game.id,
    winner: game.winner,
    reason: game.reason,
    message:
      game.winner === "draw"
        ? `Game over: ${game.reason}.`
        : `Game over by ${game.reason}. ${game.winner} wins.`,
  });
}

function createGame(whitePlayer, visibility) {
  const game = {
    id: uuidv4(),
    chess: new Chess(),
    white: whitePlayer,
    black: null,
    visibility,
    status: "waiting",
    winner: null,
    reason: null,
  };
  games.set(game.id, game);
  socketToGame.set(whitePlayer.socketId, game.id);
  return game;
}

io.on("connection", (socket) => {
  socket.on("register-presence", ({ name }) => {
    const n = (name || "Player").trim() || "Player";
    presence.set(socket.id, { name: n });
    broadcastPresence();
  });

  socket.on("request-online-users", () => {
    const users = [...presence.entries()].map(([id, v]) => ({
      name: v.name,
      id: id.slice(0, 8),
    }));
    socket.emit("online-users", { users, count: users.length });
  });

  socket.on("join-public", ({ name }) => {
    const playerName = (name || "Player").trim();
    removeFromWaitingQueue(socket.id);
    if (waitingQueue.length > 0) {
      let waiting = waitingQueue.shift();
      let game = waiting ? games.get(waiting.gameId) : null;
      while (
        waiting &&
        (!game || game.status !== "waiting" || game.black || waiting.socketId === socket.id)
      ) {
        waiting = waitingQueue.shift();
        game = waiting ? games.get(waiting.gameId) : null;
      }
      if (!game) {
        const freshGame = createGame(
          { socketId: socket.id, name: playerName },
          "public"
        );
        waitingQueue.push({ socketId: socket.id, gameId: freshGame.id });
        socket.join(freshGame.id);
        socket.emit("waiting-room", {
          gameId: freshGame.id,
          code: freshGame.id.slice(0, 8).toUpperCase(),
          message: "Waiting for an opponent...",
          visibility: "public",
        });
        return;
      }
      game.black = { socketId: socket.id, name: playerName };
      socketToGame.set(socket.id, game.id);
      socket.join(game.id);
      io.sockets.sockets.get(game.white.socketId)?.join(game.id);
      activateGame(game);
      return;
    }
    const game = createGame({ socketId: socket.id, name: playerName }, "public");
    waitingQueue.push({ socketId: socket.id, gameId: game.id });
    socket.join(game.id);
    socket.emit("waiting-room", {
      gameId: game.id,
      code: game.id.slice(0, 8).toUpperCase(),
      message: "Waiting for an opponent...",
      visibility: "public",
    });
  });

  socket.on("create-invite", ({ name }) => {
    const playerName = (name || "Player").trim();
    removeFromWaitingQueue(socket.id);
    const game = createGame({ socketId: socket.id, name: playerName }, "private");
    socket.join(game.id);
    socket.emit("waiting-room", {
      gameId: game.id,
      code: game.id.slice(0, 8).toUpperCase(),
      message: "Invite created. Share this code with a friend.",
      visibility: "private",
    });
  });

  socket.on("join-invite", ({ name, code }) => {
    const playerName = (name || "Player").trim();
    removeFromWaitingQueue(socket.id);
    const normalizedCode = (code || "").trim().toLowerCase();
    const game = [...games.values()].find(
      (g) => g.id.startsWith(normalizedCode) && g.visibility === "private"
    );

    if (!game || game.status !== "waiting" || game.black) {
      socket.emit("error-message", {
        message: "Invite not found or already in use.",
      });
      return;
    }

    game.black = { socketId: socket.id, name: playerName };
    socketToGame.set(socket.id, game.id);
    socket.join(game.id);
    io.sockets.sockets.get(game.white.socketId)?.join(game.id);
    activateGame(game);
  });

  socket.on("make-move", ({ gameId, from, to, promotion }) => {
    const game = games.get(gameId);
    if (!game || game.status !== "active" || !game.black) {
      return;
    }

    const turn = game.chess.turn();
    const playerColor = socket.id === game.white.socketId ? "w" : "b";
    if (turn !== playerColor) {
      socket.emit("error-message", { message: "Not your turn." });
      return;
    }

    const move = game.chess.move({ from, to, promotion: promotion || "q" });
    if (!move) {
      socket.emit("error-message", { message: "Illegal move." });
      return;
    }

    io.to(game.id).emit("move-played", {
      gameId: game.id,
      move,
      fen: game.chess.fen(),
      pgn: game.chess.pgn(),
      turn: game.chess.turn(),
      inCheck: game.chess.isCheck(),
    });

    resolveTerminalState(game);
    emitGameState(game);
    emitTurnNotification(game);
  });

  socket.on("restart-game", ({ gameId }) => {
    const game = games.get(gameId);
    if (!game || !game.black) {
      return;
    }
    game.chess = new Chess();
    game.status = "active";
    game.winner = null;
    game.reason = null;
    io.to(game.id).emit("game-restarted", { gameId: game.id });
    emitGameState(game);
    emitTurnNotification(game);
  });

  socket.on("leave-game", ({ gameId }) => {
    const game = games.get(gameId);
    if (!game || game.status === "finished") return;
    game.status = "finished";
    socketToGame.delete(socket.id);
    const opponentSocketId =
      game.white.socketId === socket.id
        ? game.black?.socketId
        : game.white.socketId;
    if (opponentSocketId) {
      io.to(opponentSocketId).emit("opponent-left", {
        gameId,
        message: "Opponent left the game.",
      });
    }
  });

  socket.on("offer-draw", ({ gameId }) => {
    console.log(`[offer-draw] from socket=${socket.id} gameId=${gameId}`);
    const game = games.get(gameId);
    if (!game) {
      console.log(`[offer-draw] game not found: ${gameId}`);
      return;
    }
    if (game.status !== "active") {
      console.log(`[offer-draw] game not active, status=${game.status}`);
      return;
    }
    if (!game.black) {
      console.log(`[offer-draw] game has no black player yet`);
      return;
    }
    const opponentSocketId =
      game.white.socketId === socket.id ? game.black.socketId : game.white.socketId;
    console.log(`[offer-draw] forwarding draw-offered to socket=${opponentSocketId}`);
    io.to(opponentSocketId).emit("draw-offered", { gameId });
  });

  socket.on("respond-draw", ({ gameId, accepted }) => {
    const game = games.get(gameId);
    if (!game || game.status !== "active" || !game.black) return;
    if (accepted) {
      game.status = "finished";
      game.winner = "draw";
      game.reason = "agreement";
      emitGameState(game);
      io.to(game.id).emit("game-over", {
        gameId: game.id,
        winner: "draw",
        reason: "agreement",
        message: "Game over: draw by agreement.",
      });
    } else {
      const requesterSocketId =
        game.white.socketId === socket.id ? game.black.socketId : game.white.socketId;
      io.to(requesterSocketId).emit("draw-declined", { gameId });
    }
  });

  socket.on("rejoin-game", ({ gameId, name, color }) => {
    const game = games.get(gameId);
    if (!game || game.status === "finished") {
      socket.emit("error-message", { message: "Game not found or already finished." });
      return;
    }
    const playerName = (name || "Player").trim();
    const isWhite = color === "w" && game.white.name === playerName;
    const isBlack = color === "b" && game.black?.name === playerName;
    if (!isWhite && !isBlack) {
      socket.emit("error-message", { message: "Could not rejoin: player not recognized." });
      return;
    }
    if (isWhite) {
      socketToGame.delete(game.white.socketId);
      game.white.socketId = socket.id;
    } else {
      socketToGame.delete(game.black.socketId);
      game.black.socketId = socket.id;
    }
    socketToGame.set(socket.id, gameId);
    socket.join(gameId);
    socket.emit("game-state", gamePayload(game, socket.id));
  });

  socket.on("leave-waiting", () => {
    removeFromWaitingQueue(socket.id);
    const gameId = socketToGame.get(socket.id);
    if (!gameId) return;
    const game = games.get(gameId);
    if (!game) return;
    if (game.status === "waiting" && game.white.socketId === socket.id && !game.black) {
      games.delete(gameId);
      socketToGame.delete(socket.id);
    }
  });

  socket.on("disconnect", () => {
    presence.delete(socket.id);
    broadcastPresence();
    const gameId = socketToGame.get(socket.id);
    removeFromWaitingQueue(socket.id);
    if (!gameId) {
      return;
    }
    const game = games.get(gameId);
    socketToGame.delete(socket.id);
    if (!game) {
      return;
    }
    if (game.status === "finished") {
      return;
    }
    io.to(game.id).emit("opponent-left", {
      gameId,
      message: "Opponent disconnected.",
    });
    game.status = "finished";
  });
});

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Server listening on IPv4");
});