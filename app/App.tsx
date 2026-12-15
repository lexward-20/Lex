import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { colors } from "./src/theme";
import { ChatMessage, loadHistory, sendMessage } from "./src/api";
import MemoriesScreen from "./src/MemoriesScreen";
import { onCheckIn, registerForPush } from "./src/notifications";

const GREETING: ChatMessage = {
  role: "assistant",
  content: "Lex here. What's the top priority today?",
};

function Chat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<FlatList<ChatMessage>>(null);

  useEffect(() => {
    loadHistory()
      .then((history) => setMessages(history.length ? history : [GREETING]))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function onSend() {
    const text = draft.trim();
    if (!text || sending) return;
    setDraft("");
    setError(null);
    setSending(true);
    setMessages((m) => [...m, { role: "user", content: text }, { role: "assistant", content: "" }]);
    try {
      await sendMessage(text, (chunk) =>
        setMessages((m) => {
          const last = m.at(-1)!;
          return [...m.slice(0, -1), { ...last, content: last.content + chunk }];
        }),
      );
    } catch (e) {
      setError((e as Error).message);
      setMessages((m) => (m.at(-1)?.content ? m : m.slice(0, -1)));
    } finally {
      setSending(false);
    }
  }

  return (
    <View style={{ flex: 1 }}>
      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} />
      ) : (
        <FlatList
          ref={list}
          data={messages}
          keyExtractor={(_, i) => String(i)}
          contentContainerStyle={styles.list}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
          renderItem={({ item }) => (
            <View style={[styles.bubble, item.role === "user" ? styles.user : styles.lex]}>
              <Text style={item.role === "user" ? styles.userText : styles.lexText}>
                {item.content || "…"}
              </Text>
            </View>
          )}
        />
      )}
      {error && <Text style={styles.error}>{error}</Text>}
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.composer}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Message Lex"
            multiline
          />
          <Pressable style={[styles.send, (!draft.trim() || sending) && styles.sendOff]} onPress={onSend}>
            <Text style={styles.sendText}>Send</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

function Shell() {
  const [tab, setTab] = useState<"chat" | "memories">("chat");
  // Bumping this remounts the chat so a new check-in appears in the history.
  const [chatKey, setChatKey] = useState(0);
  const [pushNote, setPushNote] = useState<string | null>(null);

  useEffect(() => {
    registerForPush()
      .then(setPushNote)
      .catch((e: Error) => setPushNote(`Push setup failed: ${e.message}`));
    return onCheckIn(() => {
      setTab("chat");
      setChatKey((k) => k + 1);
    });
  }, []);
  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Text style={styles.title}>Lex</Text>
        <View style={styles.tabs}>
          {(["chat", "memories"] as const).map((t) => (
            <Pressable key={t} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabOn]}>
              <Text style={[styles.tabText, tab === t && styles.tabTextOn]}>{t === "chat" ? "Chat" : "Memories"}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      {pushNote && tab === "chat" && <Text style={styles.note}>{pushNote}</Text>}
      {tab === "chat" ? <Chat key={chatKey} /> : <MemoriesScreen />}
      <StatusBar style="dark" />
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  note: { fontSize: 12, color: colors.muted, textAlign: "center", paddingHorizontal: 16, paddingBottom: 4 },
  header: { paddingTop: 8, paddingBottom: 8, alignItems: "center", gap: 8 },
  title: { fontSize: 20, fontWeight: "700", color: colors.ink },
  tabs: { flexDirection: "row", backgroundColor: colors.border, borderRadius: 10, padding: 2 },
  tab: { paddingVertical: 6, paddingHorizontal: 18, borderRadius: 8 },
  tabOn: { backgroundColor: colors.card },
  tabText: { color: colors.muted, fontWeight: "600" },
  tabTextOn: { color: colors.ink },
  list: { padding: 16, gap: 8 },
  bubble: { maxWidth: "82%", paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18 },
  user: { alignSelf: "flex-end", backgroundColor: colors.accent },
  lex: { alignSelf: "flex-start", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.border },
  userText: { color: "#FFFFFF", fontSize: 16, lineHeight: 22 },
  lexText: { color: colors.ink, fontSize: 16, lineHeight: 22 },
  error: { color: colors.danger, textAlign: "center", paddingHorizontal: 16, paddingBottom: 4 },
  composer: { flexDirection: "row", alignItems: "flex-end", padding: 12, gap: 8 },
  input: {
    flex: 1,
    maxHeight: 120,
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
  },
  send: { backgroundColor: colors.accent, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  sendOff: { opacity: 0.4 },
  sendText: { color: "#FFFFFF", fontWeight: "600", fontSize: 16 },
});
