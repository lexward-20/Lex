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
import { ChatMessage, loadHistory, sendMessage } from "./src/api";

const GREETING: ChatMessage = {
  role: "assistant",
  content: "Hey, I'm Lex. I'd love to get to know you. What's been on your mind today?",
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
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <Text style={styles.title}>Lex</Text>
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
      <StatusBar style="dark" />
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Chat />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#FBF8F4" },
  title: { fontSize: 20, fontWeight: "700", textAlign: "center", paddingVertical: 12, color: "#2B2420" },
  list: { padding: 16, gap: 8 },
  bubble: { maxWidth: "82%", paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18 },
  user: { alignSelf: "flex-end", backgroundColor: "#E2683C" },
  lex: { alignSelf: "flex-start", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#EDE4DA" },
  userText: { color: "#FFFFFF", fontSize: 16, lineHeight: 22 },
  lexText: { color: "#2B2420", fontSize: 16, lineHeight: 22 },
  error: { color: "#B3261E", textAlign: "center", paddingHorizontal: 16, paddingBottom: 4 },
  composer: { flexDirection: "row", alignItems: "flex-end", padding: 12, gap: 8 },
  input: {
    flex: 1,
    maxHeight: 120,
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#EDE4DA",
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
  },
  send: { backgroundColor: "#E2683C", borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  sendOff: { opacity: 0.4 },
  sendText: { color: "#FFFFFF", fontWeight: "600", fontSize: 16 },
});
