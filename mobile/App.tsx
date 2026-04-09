import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { Chess, Move, Square } from "chess.js";
import { io, Socket } from "socket.io-client";
import { Ionicons } from "@expo/vector-icons";
import {
  Alert,
  Animated,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

const C = {
  primary: "#576A8F",
  secondary: "#B7BDF7",
  bg: "#FFF8DE",
  accent: "#FF7444",
  success: "#4CAF50",
  danger: "#E53935",
  neutralDark: "#2B2F3A",
  neutralLight: "#F5F6FA",
  border: "#E0E3EB",
};

type AppRoute = "Onboarding" | "Home" | "Matchmaking" | "WaitingPrivate" | "Game";

type BottomNavProps = {
  activeTab: "grid" | "home" | "play" | "people";
  onUsername: () => void;
  onMainMenu: () => void;
  onPlayOnlinePublic: () => void;
  onOnlineUsers: () => void;
  hidePlay?: boolean;
};

type ServerGameState = {
  gameId: string;
  fen: string;
  pgn: string;
  turn: "w" | "b";
  myColor: "w" | "b";
  white: string;
  black: string | null;
  status: "waiting" | "active" | "finished";
  winner: "white" | "black" | "draw" | null;
  reason: string | null;
};

type WaitingRoomPayload = {
  gameId: string;
  code: string;
  message: string;
  visibility?: "public" | "private";
};

const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
const constantsAny = Constants as any;

const isDevice = Constants.isDevice;

const SERVER_URL = "http://192.168.100.233:4000";

function pieceUnicode(piece: string | null): string {
  if (!piece) return "";
  const map: Record<string, string> = {
    p: "♟",
    r: "♜",
    n: "♞",
    b: "♝",
    q: "♛",
    k: "♚",
    P: "♙",
    R: "♖",
    N: "♘",
    B: "♗",
    Q: "♕",
    K: "♔",
  };
  return map[piece] ?? "";
}

function pieceKey(piece: { color: "w" | "b"; type: string } | null): string | null {
  if (!piece) return null;
  return piece.color === "w" ? piece.type.toUpperCase() : piece.type;
}

const NOTIFICATIONS: { id: string; text: string }[] = [
  { id: "1", text: "Welcome to Grandmaster Chess!" },
  { id: "2", text: "Challenge a friend with a private game." },
  { id: "3", text: "Complete the Daily Challenge to build your streak." },
];

export default function App() {
  const [name, setName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [waitingCode, setWaitingCode] = useState("");
  const [waitingMessage, setWaitingMessage] = useState("");
  const [serverGameState, setServerGameState] = useState<ServerGameState | null>(null);
  const [fen, setFen] = useState(new Chess().fen());
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [possibleMoves, setPossibleMoves] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState("");
  const [gameOverMessage, setGameOverMessage] = useState("");
  const [routeName, setRouteName] = useState<AppRoute>("Onboarding");
  const [isConnected, setIsConnected] = useState(false);
  const [moveHistory, setMoveHistory] = useState<string[]>([]);
  const [showGameOverModal, setShowGameOverModal] = useState(false);
  const [showOnlineUsersModal, setShowOnlineUsersModal] = useState(false);
  const [showNotificationsModal, setShowNotificationsModal] = useState(false);
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(NOTIFICATIONS.length > 0);
  const [onlineUsersList, setOnlineUsersList] = useState<{ name: string; id: string }[]>([]);
  const socketRef = useRef<Socket | null>(null);
  const nameRef = useRef(name);
  const serverGameStateRef = useRef(serverGameState);
  const routeNameRef = useRef(routeName);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => { nameRef.current = name; }, [name]);
  useEffect(() => { serverGameStateRef.current = serverGameState; }, [serverGameState]);
  useEffect(() => { routeNameRef.current = routeName; }, [routeName]);

  const board = useMemo(() => new Chess(fen), [fen]);

  useEffect(() => {
    if (routeName !== "Matchmaking") return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.15,
          duration: 1200,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [routeName, pulseAnim]);

  useEffect(() => {
    const socket = io(SERVER_URL, {
      transports: ["polling", "websocket"],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setIsConnected(true);
      setErrorMessage("");
      socket.emit("register-presence", {
        name: nameRef.current.trim() || "Player",
      });
    });

    socket.on("reconnect", () => {
      setIsConnected(true);
      setErrorMessage("");
      socket.emit("register-presence", { name: nameRef.current.trim() || "Player" });
      const gs = serverGameStateRef.current;
      const rn = routeNameRef.current;
      if (gs && rn === "Game") {
        socket.emit("rejoin-game", {
          gameId: gs.gameId,
          name: nameRef.current.trim() || "Player",
          color: gs.myColor,
        });
      }
    });

    socket.on("reconnect_attempt", (attempt: number) => {
      setIsConnected(false);
      setErrorMessage(`Reconnecting... (attempt ${attempt}/10)`);
    });

    socket.on("reconnect_failed", () => {
      setIsConnected(false);
      setErrorMessage("Could not reconnect. Check your Wi-Fi and restart.");
    });

    socket.on("online-users", (payload: { users: { name: string; id: string }[] }) => {
      setOnlineUsersList(payload.users ?? []);
    });
    socket.on("disconnect", () => setIsConnected(false));
    socket.on("connect_error", () => {
      setIsConnected(false);
      setErrorMessage(
        `Cannot reach server at ${SERVER_URL}. Start backend on this machine and use the same Wi‑Fi.`
      );
    });

    socket.on("waiting-room", (payload: WaitingRoomPayload) => {
      setWaitingCode(payload.code);
      setWaitingMessage(payload.message);
      if (payload.visibility === "private") {
        setRouteName("WaitingPrivate");
      } else {
        setRouteName("Matchmaking");
      }
    });

    socket.on("game-state", (state: ServerGameState) => {
      setServerGameState(state);
      setFen(state.fen);
      if (state.status === "active") {
        setRouteName("Game");
        setShowGameOverModal(false);
      }
      if (state.status === "finished") {
        setShowGameOverModal(true);
      }
    });

    socket.on("move-played", (payload: { fen: string; move: Move; inCheck?: boolean }) => {
      setFen(payload.fen);
      setLastMove(payload.move);
      setMoveHistory((prev) => [...prev, payload.move.san]);
      setSelectedSquare(null);
      setPossibleMoves([]);
      setErrorMessage("");
      if (payload.inCheck) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      }
    });

    socket.on("your-turn", () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    });

    socket.on("error-message", (payload: { message: string }) => {
      setErrorMessage(payload.message);
      if (payload.message.includes("Invite not found")) {
        setRouteName("Home");
      }
    });

    socket.on("game-over", (payload: { message: string }) => {
      setGameOverMessage(payload.message);
      setShowGameOverModal(true);
    });

    socket.on("game-restarted", () => {
      setLastMove(null);
      setSelectedSquare(null);
      setPossibleMoves([]);
      setMoveHistory([]);
      setShowGameOverModal(false);
      setGameOverMessage("");
    });

    socket.on("opponent-left", (payload: { message: string }) => {
      Alert.alert("Match ended", payload.message);
      resetToHome();
    });

    socket.on("draw-offered", (payload: { gameId: string }) => {
      Alert.alert(
        "Draw Offer",
        "Your opponent offers a draw. Do you accept?",
        [
          {
            text: "Decline",
            style: "cancel",
            onPress: () =>
              socket.emit("respond-draw", { gameId: payload.gameId, accepted: false }),
          },
          {
            text: "Accept",
            onPress: () =>
              socket.emit("respond-draw", { gameId: payload.gameId, accepted: true }),
          },
        ]
      );
    });

    socket.on("draw-declined", () => {
      Alert.alert("Draw Declined", "Your opponent declined the draw offer.");
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    if (socketRef.current?.connected) {
      socketRef.current.emit("register-presence", {
        name: name.trim() || "Player",
      });
    }
  }, [name]);

  const resetToHome = () => {
    setRouteName("Home");
    setServerGameState(null);
    setWaitingCode("");
    setWaitingMessage("");
    setFen(new Chess().fen());
    setShowGameOverModal(false);
    setGameOverMessage("");
    setMoveHistory([]);
    setLastMove(null);
    setSelectedSquare(null);
    setPossibleMoves([]);
    setErrorMessage("");
  };

  const leaveWaiting = () => {
    socketRef.current?.emit("leave-waiting");
    setWaitingCode("");
    setWaitingMessage("");
    setRouteName("Home");
  };

  const playOnline = () => {
    setErrorMessage("");
    setGameOverMessage("");
    setMoveHistory([]);
    if (!socketRef.current || !isConnected) {
      setErrorMessage(`Not connected. Server: ${SERVER_URL}`);
      return;
    }
    socketRef.current.emit("join-public", { name: name.trim() || "Player" });
    setWaitingMessage("Searching for an opponent...");
    setRouteName("Matchmaking");
  };

  const playPrivate = () => {
    setErrorMessage("");
    setGameOverMessage("");
    setMoveHistory([]);
    if (!socketRef.current || !isConnected) {
      setErrorMessage(`Not connected. Server: ${SERVER_URL}`);
      return;
    }
    socketRef.current.emit("create-invite", { name: name.trim() || "Player" });
  };

  const joinFriend = () => {
    setErrorMessage("");
    setGameOverMessage("");
    setMoveHistory([]);
    if (!inviteCode.trim()) {
      setErrorMessage("Enter a game code.");
      return;
    }
    if (!socketRef.current || !isConnected) {
      setErrorMessage(`Not connected. Server: ${SERVER_URL}`);
      return;
    }
    setWaitingMessage("Joining private room...");
    setRouteName("Matchmaking");
    socketRef.current.emit("join-invite", {
      name: name.trim() || "Player",
      code: inviteCode.trim(),
    });
  };

  const onPressSquare = (square: string) => {
    if (!serverGameState || serverGameState.status !== "active") return;
    if (serverGameState.turn !== serverGameState.myColor) {
      setErrorMessage("Wait for your turn.");
      return;
    }
    if (!selectedSquare) {
      const piece = board.get(square as Square);
      if (!piece || piece.color !== serverGameState.myColor) return;
      setSelectedSquare(square);
      const moves = board
        .moves({ square: square as Square, verbose: true })
        .map((m) => m.to);
      setPossibleMoves(moves);
      return;
    }
    if (selectedSquare === square) {
      setSelectedSquare(null);
      setPossibleMoves([]);
      return;
    }
    if (!possibleMoves.includes(square)) {
      const piece = board.get(square as Square);
      if (piece && piece.color === serverGameState.myColor) {
        setSelectedSquare(square);
        const moves = board
          .moves({ square: square as Square, verbose: true })
          .map((m) => m.to);
        setPossibleMoves(moves);
      }
      return;
    }
    socketRef.current?.emit("make-move", {
      gameId: serverGameState.gameId,
      from: selectedSquare,
      to: square,
      promotion: "q",
    });
    setSelectedSquare(null);
    setPossibleMoves([]);
    setErrorMessage("");
  };

  const fileLabel = (colIndex: number) => {
    return serverGameState?.myColor === "b" ? files[7 - colIndex] : files[colIndex];
  };

  const rankLabel = (rowIndex: number) => {
    return serverGameState?.myColor === "b" ? rowIndex + 1 : 8 - rowIndex;
  };

  const displayedBoard = useMemo(() => {
    const matrix = board.board();
    if (serverGameState?.myColor === "b") {
      return [...matrix].reverse().map((row) => [...row].reverse());
    }
    return matrix;
  }, [board, serverGameState?.myColor]);

  const checkSquare = useMemo((): string | null => {
    if (!board.isCheck()) return null;
    const inCheckColor = board.turn();
    const matrix = board.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = matrix[r][c];
        if (p && p.type === "k" && p.color === inCheckColor) {
          return `${files[c]}${8 - r}`;
        }
      }
    }
    return null;
  }, [board]);

  const opponentName =
    serverGameState?.myColor === "w"
      ? serverGameState?.black ?? "Opponent"
      : serverGameState?.white ?? "Opponent";
  const myTurn =
    serverGameState?.status === "active" && serverGameState?.turn === serverGameState?.myColor;
  const myKingInCheck = myTurn && board.isCheck();
  const opponentKingInCheck = !myTurn && board.isCheck();

  const copyCode = async () => {
    if (!waitingCode) return;
    await Clipboard.setStringAsync(waitingCode);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert("Copied", "Invite code copied to clipboard.");
  };

  const onboardingSubmit = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorMessage("Please enter a username.");
      return;
    }
    setName(trimmed);
    setErrorMessage("");
    setRouteName("Home");
  };

  const requestLeaveGame = () => {
    Alert.alert("Leave game?", "You will disconnect from this match.", [
      { text: "Stay", style: "cancel" },
      {
        text: "Leave",
        style: "destructive",
        onPress: () => {
          socketRef.current?.emit("leave-game", { gameId: serverGameState?.gameId });
          resetToHome();
        },
      },
    ]);
  };

  const emitRestartGame = () => {
    socketRef.current?.emit("restart-game", { gameId: serverGameState?.gameId });
  };

  const emitOfferDraw = () => {
    const gs = serverGameStateRef.current;
    console.log("Draw offered for game:", gs?.gameId);
    if (!gs?.gameId) {
      Alert.alert("Error", "No active game found. Cannot offer draw.");
      return;
    }
    if (!socketRef.current?.connected) {
      Alert.alert("Disconnected", "You are not connected to the server.");
      return;
    }
    socketRef.current.emit("offer-draw", { gameId: gs.gameId });
  };

  const goToUsernamePage = () => {
    if (routeName === "Game") {
      Alert.alert("Leave game?", "You will leave the current match.", [
        { text: "Stay", style: "cancel" },
        {
          text: "Leave",
          style: "destructive",
          onPress: () => {
            socketRef.current?.emit("leave-game", { gameId: serverGameState?.gameId });
            resetToHome();
            setRouteName("Onboarding");
          },
        },
      ]);
      return;
    }
    if (routeName === "Matchmaking" || routeName === "WaitingPrivate") {
      socketRef.current?.emit("leave-waiting");
      setWaitingCode("");
      setWaitingMessage("");
    }
    setRouteName("Onboarding");
  };

  const goToMainMenu = () => {
    if (routeName === "Home") return;
    if (routeName === "Game") {
      Alert.alert("Leave game?", "You will leave the current match.", [
        { text: "Stay", style: "cancel" },
        {
          text: "Leave",
          style: "destructive",
          onPress: () => {
            socketRef.current?.emit("leave-game", { gameId: serverGameState?.gameId });
            resetToHome();
          },
        },
      ]);
      return;
    }
    if (routeName === "Matchmaking" || routeName === "WaitingPrivate") {
      leaveWaiting();
      return;
    }
    if (routeName === "Onboarding") {
      setRouteName("Home");
    }
  };

  const goPlayOnlinePublic = () => {
    if (routeName === "Game") {
      Alert.alert("Leave game?", "Join a public online match?", [
        { text: "Stay", style: "cancel" },
        {
          text: "Leave & join",
          onPress: () => {
            socketRef.current?.emit("leave-game", { gameId: serverGameState?.gameId });
            resetToHome();
            setTimeout(() => playOnline(), 0);
          },
        },
      ]);
      return;
    }
    if (routeName === "Matchmaking" || routeName === "WaitingPrivate") {
      leaveWaiting();
    }
    playOnline();
  };

  const openOnlineUsers = () => {
    socketRef.current?.emit("request-online-users");
    setShowOnlineUsersModal(true);
  };

  const navActiveTab: "grid" | "home" | "play" | "people" = showOnlineUsersModal
    ? "people"
    : routeName === "Onboarding"
      ? "grid"
      : routeName === "Home" || routeName === "WaitingPrivate"
        ? "home"
        : "play";

  const bottomNavProps: BottomNavProps = {
    activeTab: navActiveTab,
    onUsername: goToUsernamePage,
    onMainMenu: goToMainMenu,
    onPlayOnlinePublic: goPlayOnlinePublic,
    onOnlineUsers: openOnlineUsers,
    hidePlay: routeName === "Game",
  };

  return (
    <SafeAreaProvider>
      <>
        {routeName === "Onboarding" && (
          <OnboardingScreen
            name={name}
            onNameChange={setName}
            errorMessage={errorMessage}
            onSubmit={onboardingSubmit}
          />
        )}
        {routeName === "Home" && (
          <HomeScreen
            name={name}
            inviteCode={inviteCode}
            onInviteCodeChange={setInviteCode}
            isConnected={isConnected}
            serverUrl={SERVER_URL}
            playOnline={playOnline}
            playPrivate={playPrivate}
            joinFriend={joinFriend}
            errorMessage={errorMessage}
            onNotifications={() => {
              setShowNotificationsModal(true);
              setHasUnreadNotifications(false);
            }}
            hasUnreadNotifications={hasUnreadNotifications}
            bottomNav={bottomNavProps}
          />
        )}
        {routeName === "Matchmaking" && (
          <MatchmakingScreen
            pulseAnim={pulseAnim}
            leaveWaiting={leaveWaiting}
            waitingMessage={waitingMessage}
            displayName={name}
            bottomNav={bottomNavProps}
          />
        )}
        {routeName === "WaitingPrivate" && (
          <WaitingPrivateScreen
            leaveWaiting={leaveWaiting}
            waitingCode={waitingCode}
            waitingMessage={waitingMessage}
            copyCode={copyCode}
            bottomNav={bottomNavProps}
          />
        )}
        {routeName === "Game" && (
          <GameScreen
            opponentName={opponentName}
            myTurn={myTurn}
            onBackRequest={requestLeaveGame}
            displayedBoard={displayedBoard}
            fileLabel={fileLabel}
            rankLabel={rankLabel}
            selectedSquare={selectedSquare}
            possibleMoves={possibleMoves}
            lastMove={lastMove}
            onPressSquare={onPressSquare}
            errorMessage={errorMessage}
            moveHistory={moveHistory}
            checkSquare={checkSquare}
            myKingInCheck={myKingInCheck}
            opponentKingInCheck={opponentKingInCheck}
            showGameOverModal={showGameOverModal}
            gameOverMessage={gameOverMessage}
            setShowGameOverModal={setShowGameOverModal}
            emitRestartGame={emitRestartGame}
            onOfferDraw={emitOfferDraw}
            resetToHome={resetToHome}
            bottomNav={bottomNavProps}
          />
        )}
        <Modal
          visible={showNotificationsModal}
          transparent
          animationType="fade"
          onRequestClose={() => setShowNotificationsModal(false)}
        >
          <View style={styles.onlineModalRoot}>
            <Pressable
              style={styles.onlineModalBackdrop}
              onPress={() => setShowNotificationsModal(false)}
            />
            <View style={styles.onlineModalCard}>
              <Text style={styles.onlineModalTitle}>Notifications</Text>
              <Text style={styles.onlineModalSub}>Your latest updates</Text>
              <FlatList
                data={NOTIFICATIONS}
                keyExtractor={(item) => item.id}
                style={styles.onlineList}
                renderItem={({ item }) => (
                  <View style={styles.onlineRow}>
                    <Ionicons name="notifications-outline" size={20} color={C.primary} />
                    <Text style={styles.onlineName}>{item.text}</Text>
                  </View>
                )}
              />
              <Pressable
                style={styles.onlineCloseBtn}
                onPress={() => setShowNotificationsModal(false)}
              >
                <Text style={styles.onlineCloseText}>Close</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
        <Modal
          visible={showOnlineUsersModal}
          transparent
          animationType="fade"
          onRequestClose={() => setShowOnlineUsersModal(false)}
        >
          <View style={styles.onlineModalRoot}>
            <Pressable
              style={styles.onlineModalBackdrop}
              onPress={() => setShowOnlineUsersModal(false)}
            />
            <View style={styles.onlineModalCard}>
              <Text style={styles.onlineModalTitle}>Online players</Text>
              <Text style={styles.onlineModalSub}>
                {onlineUsersList.length} connected · server presence
              </Text>
              <FlatList
                data={onlineUsersList}
                keyExtractor={(item) => item.id}
                style={styles.onlineList}
                renderItem={({ item }) => (
                  <View style={styles.onlineRow}>
                    <Ionicons name="person-circle-outline" size={22} color={C.primary} />
                    <Text style={styles.onlineName}>{item.name}</Text>
                  </View>
                )}
                ListEmptyComponent={
                  <Text style={styles.onlineEmpty}>No players listed yet.</Text>
                }
              />
              <Pressable
                style={styles.onlineCloseBtn}
                onPress={() => setShowOnlineUsersModal(false)}
              >
                <Text style={styles.onlineCloseText}>Close</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      </>
    </SafeAreaProvider>
  );
}

const onboardingStyles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  gradient: {
    paddingTop: 56,
    paddingHorizontal: 24,
    paddingBottom: 120,
    alignItems: "center",
  },
  heroIcon: {
    width: 120,
    height: 120,
    borderRadius: 28,
    backgroundColor: "rgba(255,255,255,0.5)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 20,
  },
  headline: { fontSize: 28, fontWeight: "800", textAlign: "center", lineHeight: 34 },
  sub: { marginTop: 12, marginBottom: 32, color: C.primary, textAlign: "center", fontSize: 16, lineHeight: 24 },
  sheet: {
    flex: 1,
    backgroundColor: "#fff",
    marginTop: -72,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingHorizontal: 24,
    paddingTop: 48,
    paddingBottom: 32,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: -4 },
    elevation: 8,
  },
  badge: {
    alignSelf: "center",
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: C.secondary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  cta: {
    backgroundColor: C.accent,
    borderRadius: 999,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 16,
  },
  ctaText: { color: "#fff", fontWeight: "800", fontSize: 17 },
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  scrollPad: { padding: 20, paddingBottom: 60 },
  homeHeader: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
    overflow: "hidden",
    shadowColor: C.primary,
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  avatarInitial: {
    fontSize: 18,
    fontWeight: "800",
    color: "#fff",
  },
  welcomeSmall: { color: `${C.primary}99`, fontSize: 13 },
  welcomeName: { color: C.primary, fontSize: 20, fontWeight: "800" },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.border,
  },
  notifDot: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.accent,
  },
  connHint: { fontSize: 11, color: `${C.primary}99`, marginBottom: 16 },
  dailyCard: {
    backgroundColor: "#fff",
    borderRadius: 22,
    padding: 18,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 20,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  dailyTag: { color: C.accent, fontSize: 11, fontWeight: "800", letterSpacing: 1 },
  dailyTitle: { color: C.primary, fontSize: 22, fontWeight: "800", marginTop: 4 },
  streakRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 },
  streakText: { color: C.primary, fontSize: 13 },
  puzzleIcon: {
    width: 56,
    height: 56,
    borderRadius: 14,
    backgroundColor: C.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionLabel: {
    color: `${C.primary}99`,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 1,
    marginBottom: 10,
  },
  playOnlineCard: {
    backgroundColor: C.accent,
    borderRadius: 20,
    padding: 18,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  playPrivateCard: {
    backgroundColor: "#F0F2F8",
    borderRadius: 20,
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 18,
    borderWidth: 1.5,
    borderColor: C.border,
  },
  playIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  playTitle: { color: C.primary, fontSize: 17, fontWeight: "800" },
  playSub: { color: C.primary, fontSize: 13, opacity: 0.85, marginTop: 2 },
  chevronCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  joinCard: {
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 16,
    borderLeftWidth: 5,
    borderLeftColor: C.accent,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  joinRow: { flexDirection: "row", alignItems: "center", marginBottom: 12 },
  joinIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.accent,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  joinTitle: { color: C.primary, fontWeight: "800", fontSize: 16 },
  joinSub: { color: `${C.primary}aa`, fontSize: 13, marginTop: 2 },
  joinInputs: { flexDirection: "row", gap: 10, alignItems: "center" },
  joinInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 14,
    fontWeight: "700",
    color: C.primary,
    backgroundColor: C.neutralLight,
  },
  joinBtn: {
    backgroundColor: C.accent,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 14,
  },
  joinBtnText: { color: "#fff", fontWeight: "800" },
  errorBanner: { color: C.danger, marginTop: 12, textAlign: "center" },
  errorSmall: { color: C.danger, marginBottom: 8 },
  mmTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.border,
  },
  mmTitle: { color: C.primary, fontSize: 18, fontWeight: "800" },
  mmAvatarWrap: {
    alignItems: "center",
    justifyContent: "center",
    height: 160,
    marginTop: 8,
  },
  mmRing: {
    position: "absolute",
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 2,
    borderColor: `${C.accent}55`,
  },
  mmRing2: {
    position: "absolute",
    width: 180,
    height: 180,
    borderRadius: 90,
    borderWidth: 1,
    borderColor: `${C.accent}33`,
  },
  mmAvatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 3,
    borderColor: C.secondary,
  },
  mmCard: {
    marginHorizontal: 20,
    backgroundColor: "#fff",
    borderRadius: 22,
    padding: 20,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 14,
    elevation: 3,
  },
  mmSearching: { color: C.primary, fontSize: 20, fontWeight: "800" },
  mmSmallCaps: {
    color: C.primary,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1,
    marginTop: 8,
    opacity: 0.7,
  },
  mmEst: { color: `${C.primary}99`, fontSize: 13, marginTop: 4 },
  mmMiniRow: { flexDirection: "row", gap: 12, marginTop: 16 },
  mmMini: {
    flex: 1,
    backgroundColor: C.secondary,
    borderRadius: 14,
    padding: 12,
    alignItems: "center",
  },
  mmMiniTitle: { color: C.primary, fontWeight: "800", marginTop: 4 },
  mmMiniSub: { color: `${C.primary}aa`, fontSize: 12, marginTop: 2 },
  mmStatusText: { color: C.primary, marginTop: 14, textAlign: "center", fontSize: 14 },
  cancelSearchBtn: {
    marginHorizontal: 20,
    marginTop: 16,
    backgroundColor: "#fff",
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.border,
  },
  cancelSearchText: { color: C.primary, fontWeight: "700", fontSize: 16 },
  mmFooterCard: {
    marginHorizontal: 20,
    marginTop: 16,
    backgroundColor: "#fff",
    borderRadius: 22,
    padding: 16,
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.border,
  },
  mmReadonlyName: { color: C.primary, fontSize: 16, fontWeight: "700" },
  privateHero: { alignItems: "center", paddingVertical: 24 },
  privateTitle: { color: C.primary, fontSize: 22, fontWeight: "800", marginTop: 12 },
  privateSub: { color: `${C.primary}aa`, textAlign: "center", marginTop: 8, paddingHorizontal: 24 },
  codeBigWrap: {
    marginHorizontal: 20,
    backgroundColor: "#fff",
    borderRadius: 22,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.border,
  },
  codeBig: {
    color: C.primary,
    fontSize: 36,
    fontWeight: "900",
    letterSpacing: 6,
    marginBottom: 16,
  },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: C.accent,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
  },
  copyBtnText: { color: "#fff", fontWeight: "800" },
  hintCenter: {
    textAlign: "center",
    color: `${C.primary}99`,
    marginTop: 16,
    paddingHorizontal: 32,
    fontSize: 13,
  },
  gameTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  gameTitle: { color: C.primary, fontSize: 18, fontWeight: "800" },
  playerCard: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 8,
    marginTop: 6,
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 8,
    borderWidth: 1,
    borderColor: C.border,
  },
  playerCardMe: {
    borderColor: C.accent,
    borderWidth: 2,
  },
  playerCardCheck: {
    borderColor: C.danger,
    borderWidth: 2,
    backgroundColor: "rgba(229,57,53,0.07)",
  },
  miniAv: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.neutralLight,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
  },
  pName: { color: C.primary, fontWeight: "800", fontSize: 14 },
  pMeta: { color: `${C.primary}99`, fontSize: 11, marginTop: 1 },
  timerPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: C.neutralLight,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  timerPillActive: { backgroundColor: C.accent },
  timerText: { color: C.primary, fontWeight: "700", fontSize: 12 },
  boardOuter: { paddingHorizontal: 4, marginTop: 6 },
  board: {
    borderRadius: 12,
    overflow: "hidden",
    aspectRatio: 1,
    borderWidth: 2,
    borderColor: C.border,
  },
  boardRow: { flex: 1, flexDirection: "row" },
  square: { flex: 1, justifyContent: "center", alignItems: "center" },
  sqLight: { backgroundColor: "#F0D9B5" },
  sqDark: { backgroundColor: "#B58863" },
  sqSelected: { backgroundColor: "rgba(20, 85, 30, 0.5)" },
  sqLast: { backgroundColor: "rgba(246, 246, 105, 0.45)" },
  sqCheck: { backgroundColor: "rgba(220, 40, 40, 0.78)" },
  moveDot: {
    position: "absolute",
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "rgba(0,0,0,0.25)",
    borderWidth: 0,
  },
  piece: { fontSize: 28, fontWeight: "400" },
  pieceW: {
    color: "#fff",
    textShadowColor: "rgba(0,0,0,0.7)",
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 4,
  },
  pieceB: {
    color: "#1a1a2e",
    textShadowColor: "rgba(255,255,255,0.15)",
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 2,
  },
  gameActions: {
    flexDirection: "row",
    marginHorizontal: 8,
    marginTop: 8,
    gap: 8,
    alignItems: "center",
    justifyContent: "flex-end",
  },
  gameActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#fff",
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.border,
  },
  gameActionText: { color: C.primary, fontWeight: "600", fontSize: 13 },
  gameActionIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.border,
  },
  movesLabel: {
    marginLeft: 10,
    marginTop: 8,
    color: `${C.primary}99`,
    fontWeight: "700",
    fontSize: 11,
    letterSpacing: 0.8,
  },
  movePairsContainer: {
    marginHorizontal: 8,
    marginTop: 4,
  },
  movePairRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 3,
    borderBottomWidth: 1,
    borderBottomColor: `${C.border}88`,
  },
  movePairNum: {
    width: 24,
    color: `${C.primary}66`,
    fontSize: 11,
    fontWeight: "700",
  },
  movePairWhite: {
    flex: 1,
    color: C.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  movePairBlack: {
    flex: 1,
    color: C.primary,
    fontSize: 13,
    fontWeight: "400",
  },
  moveChip: {
    backgroundColor: "#fff",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
    marginVertical: 8,
    marginLeft: 16,
    borderWidth: 1,
    borderColor: C.border,
  },
  moveText: { color: C.primary, fontSize: 13 },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(43,47,58,0.45)",
    justifyContent: "center",
    padding: 24,
  },
  resultCard: {
    backgroundColor: "#fff",
    borderRadius: 28,
    padding: 24,
    alignItems: "center",
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 8,
  },
  resultAvatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: C.bg,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
    borderWidth: 3,
    borderColor: C.secondary,
  },
  resultTitle: { color: C.primary, fontSize: 22, fontWeight: "800" },
  resultSub: { color: `${C.primary}aa`, textAlign: "center", marginTop: 8, marginBottom: 20 },
  rematchBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: C.accent,
    width: "100%",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 999,
    marginBottom: 12,
  },
  rematchText: { color: "#fff", fontWeight: "800", fontSize: 16 },
  resultRow: { flexDirection: "row", gap: 12, width: "100%" },
  reviewBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.secondary,
    paddingVertical: 12,
    borderRadius: 16,
  },
  reviewText: { color: C.primary, fontWeight: "700" },
  menuBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.bg,
    paddingVertical: 12,
    borderRadius: 16,
  },
  menuText: { color: C.primary, fontWeight: "700" },
  navIconBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 3,
  },
  navLabel: {
    fontSize: 10,
    fontWeight: "600",
  },
  onlineModalRoot: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  onlineModalBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(43,47,58,0.45)",
  },
  onlineModalCard: {
    backgroundColor: "#fff",
    borderRadius: 24,
    padding: 20,
    maxHeight: "80%",
    zIndex: 1,
  },
  onlineModalTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: C.primary,
    textAlign: "center",
  },
  onlineModalSub: {
    fontSize: 13,
    color: `${C.primary}99`,
    marginBottom: 12,
    textAlign: "center",
  },
  onlineList: {
    maxHeight: 320,
  },
  onlineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  onlineName: {
    fontSize: 16,
    color: C.neutralDark,
    fontWeight: "600",
  },
  onlineEmpty: {
    textAlign: "center",
    color: `${C.primary}99`,
    padding: 16,
  },
  onlineCloseBtn: {
    marginTop: 12,
    backgroundColor: C.accent,
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center",
  },
  onlineCloseText: { color: "#fff", fontWeight: "800", fontSize: 16 },
  bottomNav: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 8,
    backgroundColor: "#fff",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    marginTop: "auto",
    borderTopWidth: 1,
    borderColor: C.border,
  },
  navPlay: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: C.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  chatDot: {
    position: "absolute",
    top: -2,
    right: -2,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.danger,
  },
  settingsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    marginBottom: 4,
  },
  settingsRowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  settingsRowLabel: {
    fontSize: 16,
    color: C.primary,
    fontWeight: "600",
  },
  settingsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  settingsBtnDanger: {
    borderBottomWidth: 0,
    marginTop: 4,
  },
  settingsBtnText: {
    fontSize: 16,
    color: C.primary,
    fontWeight: "600",
  },
});

type BoardMatrix = ReturnType<Chess["board"]>;

const sheetLabelTextStyle = {
  color: C.primary,
  fontWeight: "700" as const,
  fontSize: 13,
  marginBottom: 6,
};
const sheetInputStyle = {
  borderWidth: 1,
  borderColor: C.border,
  borderRadius: 14,
  paddingHorizontal: 14,
  paddingVertical: 12,
  fontSize: 16,
  color: C.neutralDark,
  backgroundColor: "#fff",
};

function BottomNav({
  activeTab,
  onUsername,
  onMainMenu,
  onPlayOnlinePublic,
  onOnlineUsers,
  hidePlay,
}: BottomNavProps) {
  return (
    <View style={styles.bottomNav}>
      <Pressable onPress={onUsername} hitSlop={10} style={styles.navIconBtn}>
        <Ionicons
          name="grid-outline"
          size={22}
          color={activeTab === "grid" ? C.accent : C.primary}
        />
        <Text style={[styles.navLabel, { color: activeTab === "grid" ? C.accent : C.primary }]}>
          Home
        </Text>
      </Pressable>
      <Pressable onPress={onMainMenu} hitSlop={10} style={styles.navIconBtn}>
        <Ionicons
          name="school-outline"
          size={22}
          color={activeTab === "home" ? C.accent : C.primary}
        />
        <Text style={[styles.navLabel, { color: activeTab === "home" ? C.accent : C.primary }]}>
          Menu
        </Text>
      </Pressable>
      {!hidePlay ? (
        <Pressable onPress={onPlayOnlinePublic} style={styles.navIconBtn}>
          <View style={styles.navPlay}>
            <Ionicons name="play" size={22} color="#fff" />
          </View>
          <Text style={[styles.navLabel, { color: activeTab === "play" ? C.accent : C.primary }]}>
            Play
          </Text>
        </Pressable>
      ) : (
        <View style={{ width: 52 }} />
      )}
      <Pressable onPress={onOnlineUsers} hitSlop={10} style={styles.navIconBtn}>
        <Ionicons
          name="people-outline"
          size={22}
          color={activeTab === "people" ? C.accent : C.primary}
        />
        <Text style={[styles.navLabel, { color: activeTab === "people" ? C.accent : C.primary }]}>
          Profile
        </Text>
      </Pressable>
    </View>
  );
}

function OnboardingScreen({
  name,
  onNameChange,
  errorMessage,
  onSubmit,
}: {
  name: string;
  onNameChange: (text: string) => void;
  errorMessage: string;
  onSubmit: () => void;
}) {
  const scaleAnim = useRef(new Animated.Value(1)).current;

  const onPressIn = () => {
    Animated.spring(scaleAnim, { toValue: 0.96, useNativeDriver: true }).start();
  };
  const onPressOut = () => {
    Animated.spring(scaleAnim, { toValue: 1, useNativeDriver: true }).start();
  };

  return (
    <View style={onboardingStyles.root}>
      <StatusBar style="dark" />
      <LinearGradient colors={[C.secondary, C.bg]} style={onboardingStyles.gradient}>
        <View style={onboardingStyles.heroIcon}>
          <Text style={{ fontSize: 72, color: C.primary }}>♟</Text>
        </View>
        <Text style={onboardingStyles.headline}>
          <Text style={{ color: C.primary }}>Master Your{"\n"}</Text>
          <Text style={{ color: C.accent }}>Chess Game</Text>
        </Text>
        <Text style={onboardingStyles.sub}>
          Play and improve your chess skills online.
        </Text>
      </LinearGradient>
      <View style={onboardingStyles.sheet}>
        <View style={onboardingStyles.badge}>
          <Ionicons name="grid" size={22} color={C.primary} />
        </View>
        <Text style={sheetLabelTextStyle}>Username</Text>
        <TextInput
          value={name}
          onChangeText={onNameChange}
          style={sheetInputStyle}
          placeholder="Enter your username"
          placeholderTextColor={`${C.primary}88`}
        />
        {!!errorMessage && <Text style={styles.errorSmall}>{errorMessage}</Text>}
        <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>
          <Pressable
            style={onboardingStyles.cta}
            onPress={onSubmit}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
          >
            <Text style={onboardingStyles.ctaText}>Start</Text>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}

function HomeScreen({
  name,
  inviteCode,
  onInviteCodeChange,
  isConnected,
  playOnline,
  playPrivate,
  joinFriend,
  errorMessage,
  onNotifications,
  hasUnreadNotifications,
  bottomNav,
}: {
  name: string;
  inviteCode: string;
  onInviteCodeChange: (text: string) => void;
  isConnected: boolean;
  serverUrl: string;
  playOnline: () => void;
  playPrivate: () => void;
  joinFriend: () => void;
  errorMessage: string;
  onNotifications: () => void;
  hasUnreadNotifications: boolean;
  bottomNav: BottomNavProps;
}) {
  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <StatusBar style="dark" />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollPad}
      >
        <View style={styles.homeHeader}>
          <LinearGradient
            colors={[C.secondary, C.primary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.avatar}
          >
            <Text style={styles.avatarInitial}>{(name || "P")[0].toUpperCase()}</Text>
          </LinearGradient>
          <View style={{ flex: 1 }}>
            <Text style={styles.welcomeName}>Welcome back, {name || "Player"}</Text>
          </View>
          <Pressable style={styles.iconCircle} onPress={onNotifications}>
            <Ionicons name="notifications-outline" size={22} color={C.primary} />
            {NOTIFICATIONS.length > 0 && hasUnreadNotifications && <View style={styles.notifDot} />}
          </Pressable>
        </View>

        <Text style={[styles.connHint, { color: isConnected ? C.success : C.danger }]}>
          {isConnected ? "● Online" : "● Offline"}
        </Text>

        <Text style={styles.sectionLabel}>PLAY MODES</Text>

        <Pressable style={styles.playOnlineCard} onPress={playOnline}>
          <View style={[styles.playIconWrap, { backgroundColor: "rgba(255,255,255,0.2)" }]}>
            <Ionicons name="globe-outline" size={24} color="#fff" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.playTitle, { color: "#fff" }]}>Play Online</Text>
            <Text style={[styles.playSub, { color: "rgba(255,255,255,0.85)" }]}>
              Match with players globally
            </Text>
          </View>
          <View style={[styles.chevronCircle, { backgroundColor: "rgba(255,255,255,0.2)" }]}>
            <Ionicons name="chevron-forward" size={18} color="#fff" />
          </View>
        </Pressable>

        <Pressable style={styles.playPrivateCard} onPress={playPrivate}>
          <View style={[styles.playIconWrap, { backgroundColor: C.neutralLight }]}>
            <Ionicons name="lock-closed-outline" size={22} color={C.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.playTitle}>Play Private</Text>
            <Text style={styles.playSub}>Create a room and share the code</Text>
          </View>
          <View style={[styles.chevronCircle, { backgroundColor: C.neutralLight }]}>
            <Ionicons name="chevron-forward" size={18} color={C.primary} />
          </View>
        </Pressable>

        <View style={styles.joinCard}>
          <View style={styles.joinRow}>
            <View style={styles.joinIconBadge}>
              <Ionicons name="people" size={18} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.joinTitle}>Join a Friend</Text>
              <Text style={styles.joinSub}>Enter code to join a private match</Text>
            </View>
          </View>
          <View style={styles.joinInputs}>
            <TextInput
              value={inviteCode}
              onChangeText={onInviteCodeChange}
              style={styles.joinInput}
              placeholder="Enter code (e.g. ABC123)"
              placeholderTextColor={`${C.primary}66`}
              autoCapitalize="characters"
            />
            <Pressable style={styles.joinBtn} onPress={joinFriend}>
              <Text style={styles.joinBtnText}>Join</Text>
            </Pressable>
          </View>
        </View>

        {!!errorMessage && <Text style={styles.errorBanner}>{errorMessage}</Text>}
      </ScrollView>
      <BottomNav {...bottomNav} />
    </SafeAreaView>
  );
}

function MatchmakingScreen({
  pulseAnim,
  leaveWaiting,
  waitingMessage,
  displayName,
  bottomNav,
}: {
  pulseAnim: Animated.Value;
  leaveWaiting: () => void;
  waitingMessage: string;
  displayName: string;
  bottomNav: BottomNavProps;
}) {
  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <StatusBar style="dark" />
      <View style={styles.mmTop}>
        <Pressable style={styles.backBtn} onPress={leaveWaiting}>
          <Ionicons name="arrow-back" size={22} color={C.primary} />
        </Pressable>
        <Text style={styles.mmTitle}>Matchmaking</Text>
        <View style={{ width: 40 }} />
      </View>

      <View style={styles.mmAvatarWrap}>
        <Animated.View style={[styles.mmRing, { transform: [{ scale: pulseAnim }] }]} />
        <Animated.View style={[styles.mmRing2, { transform: [{ scale: pulseAnim }] }]} />
        <View style={styles.mmAvatar}>
          <Ionicons name="person" size={40} color={C.primary} />
        </View>
      </View>

      <View style={styles.mmCard}>
        <Text style={styles.mmSearching}>Searching...</Text>
        <Text style={styles.mmSmallCaps}>SEARCHING FOR</Text>
        <Text style={styles.mmEst}>Estimated time: 0:45</Text>
        <View style={styles.mmMiniRow}>
          <View style={styles.mmMini}>
            <Ionicons name="time-outline" size={20} color={C.primary} />
            <Text style={styles.mmMiniTitle}>10 min</Text>
            <Text style={styles.mmMiniSub}>Rapid</Text>
          </View>
          <View style={styles.mmMini}>
            <Ionicons name="trophy" size={20} color={C.accent} />
            <Text style={styles.mmMiniTitle}>Casual</Text>
            <Text style={styles.mmMiniSub}>Friendly</Text>
          </View>
        </View>
        <Text style={styles.mmStatusText}>{waitingMessage}</Text>
      </View>

      <Pressable style={styles.cancelSearchBtn} onPress={leaveWaiting}>
        <Text style={styles.cancelSearchText}>Cancel Search</Text>
      </Pressable>

      <View style={styles.mmFooterCard}>
        <View style={onboardingStyles.badge}>
          <Ionicons name="grid" size={20} color={C.primary} />
        </View>
        <Text style={sheetLabelTextStyle}>Username</Text>
        <Text style={styles.mmReadonlyName}>{displayName}</Text>
      </View>
      <BottomNav {...bottomNav} />
    </SafeAreaView>
  );
}

function WaitingPrivateScreen({
  leaveWaiting,
  waitingCode,
  waitingMessage,
  copyCode,
  bottomNav,
}: {
  leaveWaiting: () => void;
  waitingCode: string;
  waitingMessage: string;
  copyCode: () => void;
  bottomNav: BottomNavProps;
}) {
  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <StatusBar style="dark" />
      <View style={styles.mmTop}>
        <Pressable style={styles.backBtn} onPress={leaveWaiting}>
          <Ionicons name="arrow-back" size={22} color={C.primary} />
        </Pressable>
        <Text style={styles.mmTitle}>Private Room</Text>
        <View style={{ width: 40 }} />
      </View>

      <View style={styles.privateHero}>
        <Ionicons name="lock-closed" size={36} color={C.accent} />
        <Text style={styles.privateTitle}>Share this code</Text>
        <Text style={styles.privateSub}>{waitingMessage}</Text>
      </View>

      <View style={styles.codeBigWrap}>
        <Text style={styles.codeBig}>{waitingCode || "········"}</Text>
        <Pressable style={styles.copyBtn} onPress={copyCode}>
          <Ionicons name="copy-outline" size={18} color="#fff" />
          <Text style={styles.copyBtnText}>Copy</Text>
        </Pressable>
      </View>

      <Text style={styles.hintCenter}>White moves first when your friend joins.</Text>

      <Pressable style={styles.cancelSearchBtn} onPress={leaveWaiting}>
        <Text style={styles.cancelSearchText}>Cancel</Text>
      </Pressable>
      <BottomNav {...bottomNav} />
    </SafeAreaView>
  );
}

function GameScreen({
  opponentName,
  myTurn,
  onBackRequest,
  displayedBoard,
  fileLabel,
  rankLabel,
  selectedSquare,
  possibleMoves,
  lastMove,
  onPressSquare,
  errorMessage,
  moveHistory,
  checkSquare,
  myKingInCheck,
  opponentKingInCheck,
  showGameOverModal,
  gameOverMessage,
  setShowGameOverModal,
  emitRestartGame,
  onOfferDraw,
  resetToHome,
  bottomNav,
}: {
  opponentName: string;
  myTurn: boolean;
  onBackRequest: () => void;
  displayedBoard: BoardMatrix;
  fileLabel: (colIndex: number) => string;
  rankLabel: (rowIndex: number) => number;
  selectedSquare: string | null;
  possibleMoves: string[];
  lastMove: Move | null;
  onPressSquare: (square: string) => void;
  errorMessage: string;
  moveHistory: string[];
  checkSquare: string | null;
  myKingInCheck: boolean;
  opponentKingInCheck: boolean;
  showGameOverModal: boolean;
  gameOverMessage: string;
  setShowGameOverModal: (v: boolean) => void;
  emitRestartGame: () => void;
  onOfferDraw: () => void;
  resetToHome: () => void;
  bottomNav: BottomNavProps;
}) {
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <StatusBar style="dark" />
      <View style={styles.gameTop}>
        <Pressable style={styles.backBtn} onPress={onBackRequest}>
          <Ionicons name="arrow-back" size={22} color={C.primary} />
        </Pressable>
        <Text style={styles.gameTitle}>Grandmaster</Text>
        <Pressable style={styles.gameActionIcon} onPress={() => setShowSettingsModal(true)}>
          <Ionicons name="settings-outline" size={18} color={C.primary} />
        </Pressable>
      </View>

      <View style={styles.playerCard}>
        <View style={styles.miniAv}>
          <Ionicons name="person" size={18} color={C.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.pName}>{opponentName}</Text>
          <Text
            style={[
              styles.pMeta,
              opponentKingInCheck
                ? { color: C.danger, fontWeight: "700" }
                : !myTurn && { color: C.accent, fontWeight: "700" },
            ]}
          >
            {opponentKingInCheck ? "⚠ In Check!" : !myTurn ? "Opponent's turn" : "Waiting..."}
          </Text>
        </View>
        <View style={[styles.timerPill, !myTurn && styles.timerPillActive]}>
          <Ionicons name="time-outline" size={14} color={!myTurn ? "#fff" : C.primary} />
          <Text style={[styles.timerText, !myTurn && { color: "#fff" }]}>Live</Text>
        </View>
      </View>

      <View style={styles.boardOuter}>
        <View style={styles.board}>
          {displayedBoard.map((row, rowIdx) => (
            <View key={rowIdx.toString()} style={styles.boardRow}>
              {row.map((piece, colIdx) => {
                const square = `${fileLabel(colIdx)}${rankLabel(rowIdx)}`;
                const isDark = (rowIdx + colIdx) % 2 === 1;
                const isSelected = selectedSquare === square;
                const isTarget = possibleMoves.includes(square);
                const movedFrom = lastMove?.from === square;
                const movedTo = lastMove?.to === square;
                const pk = pieceKey(piece);
                return (
                  <Pressable
                    key={square}
                    onPress={() => onPressSquare(square)}
                    style={[
                      styles.square,
                      isDark ? styles.sqDark : styles.sqLight,
                      checkSquare === square && styles.sqCheck,
                      isSelected && styles.sqSelected,
                      (movedFrom || movedTo) && !isSelected && styles.sqLast,
                    ]}
                  >
                    {isTarget && !isSelected && <View style={styles.moveDot} />}
                    {!!pk && (
                      <Text
                        style={[
                          styles.piece,
                          piece?.color === "w" ? styles.pieceW : styles.pieceB,
                        ]}
                      >
                        {pieceUnicode(pk)}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </View>

      <View style={[styles.playerCard, myTurn && styles.playerCardMe, myKingInCheck && styles.playerCardCheck]}>
        <View style={styles.miniAv}>
          <Ionicons name="person" size={18} color={myKingInCheck ? C.danger : C.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.pName}>You</Text>
          <Text
            style={[
              styles.pMeta,
              myKingInCheck
                ? { color: C.danger, fontWeight: "700" }
                : myTurn && { color: C.accent, fontWeight: "700" },
            ]}
          >
            {myKingInCheck ? "⚠ In Check!" : myTurn ? "Your turn" : "Waiting..."}
          </Text>
        </View>
        <View style={[styles.timerPill, myTurn && styles.timerPillActive]}>
          <Ionicons name="time-outline" size={14} color={myTurn ? "#fff" : C.primary} />
          <Text style={[styles.timerText, myTurn && { color: "#fff" }]}>Live</Text>
        </View>
      </View>

      <View style={styles.gameActions}>
        <Pressable style={styles.gameActionBtn} onPress={onOfferDraw}>
          <Ionicons name="hand-left-outline" size={15} color={C.primary} />
          <Text style={styles.gameActionText}>Draw</Text>
        </Pressable>
        <Pressable style={styles.gameActionBtn} onPress={emitRestartGame}>
          <Ionicons name="refresh" size={15} color={C.primary} />
          <Text style={styles.gameActionText}>Rematch</Text>
        </Pressable>
      </View>

      {moveHistory.length > 0 && (
        <>
          <Text style={styles.movesLabel}>MOVES</Text>
          <ScrollView
            horizontal={false}
            style={styles.movePairsContainer}
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
          >
            {Array.from({ length: Math.ceil(moveHistory.length / 2) })
              .slice(-4)
              .map((_, pairIdx) => {
                const actualPair = Math.ceil(moveHistory.length / 2) - 4 + pairIdx;
                const moveNum = actualPair + 1;
                const white = moveHistory[actualPair * 2];
                const black = moveHistory[actualPair * 2 + 1];
                return (
                  <View key={moveNum} style={styles.movePairRow}>
                    <Text style={styles.movePairNum}>{moveNum}.</Text>
                    <Text style={styles.movePairWhite}>{white}</Text>
                    <Text style={styles.movePairBlack}>{black ?? ""}</Text>
                  </View>
                );
              })}
          </ScrollView>
        </>
      )}

      {!!errorMessage && <Text style={styles.errorBanner}>{errorMessage}</Text>}

      <Modal visible={showGameOverModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.resultCard}>
            <View style={styles.resultAvatar}>
              <Ionicons name="trophy" size={32} color={C.accent} />
            </View>
            <Text style={styles.resultTitle}>Game over</Text>
            <Text style={styles.resultSub}>{gameOverMessage || "The game has ended."}</Text>
            <Pressable
              style={styles.rematchBtn}
              onPress={() => {
                setShowGameOverModal(false);
                emitRestartGame();
              }}
            >
              <Ionicons name="refresh" size={20} color="#fff" />
              <Text style={styles.rematchText}>Rematch</Text>
            </Pressable>
            <View style={styles.resultRow}>
              <Pressable style={styles.reviewBtn} onPress={() => setShowGameOverModal(false)}>
                <Ionicons name="search" size={18} color={C.primary} />
                <Text style={styles.reviewText}>Review</Text>
              </Pressable>
              <Pressable
                style={styles.menuBtn}
                onPress={() => {
                  setShowGameOverModal(false);
                  resetToHome();
                }}
              >
                <Ionicons name="home-outline" size={18} color={C.primary} />
                <Text style={styles.menuText}>Menu</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={showSettingsModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowSettingsModal(false)}
      >
        <View style={styles.onlineModalRoot}>
          <Pressable
            style={styles.onlineModalBackdrop}
            onPress={() => setShowSettingsModal(false)}
          />
          <View style={styles.onlineModalCard}>
            <Text style={styles.onlineModalTitle}>Settings</Text>

            <View style={styles.settingsRow}>
              <View style={styles.settingsRowLeft}>
                <Ionicons name="volume-mute-outline" size={20} color={C.primary} />
                <Text style={styles.settingsRowLabel}>Mute Sounds</Text>
              </View>
              <Switch
                value={isMuted}
                onValueChange={setIsMuted}
                trackColor={{ false: C.border, true: C.accent }}
                thumbColor="#fff"
              />
            </View>

            <Pressable
              style={styles.settingsBtn}
              onPress={() => { setShowSettingsModal(false); emitRestartGame(); }}
            >
              <Ionicons name="refresh" size={20} color={C.primary} />
              <Text style={styles.settingsBtnText}>Restart Game</Text>
            </Pressable>

            <Pressable
              style={styles.settingsBtn}
              onPress={() => { setShowSettingsModal(false); resetToHome(); }}
            >
              <Ionicons name="home-outline" size={20} color={C.primary} />
              <Text style={styles.settingsBtnText}>Main Menu</Text>
            </Pressable>

            <Pressable
              style={[styles.settingsBtn, styles.settingsBtnDanger]}
              onPress={() => { setShowSettingsModal(false); onBackRequest(); }}
            >
              <Ionicons name="exit-outline" size={20} color={C.danger} />
              <Text style={[styles.settingsBtnText, { color: C.danger }]}>Leave Match</Text>
            </Pressable>

            <Pressable
              style={styles.onlineCloseBtn}
              onPress={() => setShowSettingsModal(false)}
            >
              <Text style={styles.onlineCloseText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <BottomNav {...bottomNav} />
    </SafeAreaView>
  );
}
