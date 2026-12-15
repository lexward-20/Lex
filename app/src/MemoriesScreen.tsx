import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  SectionList,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  CheckIn,
  Memory,
  cancelCheckIn,
  deleteMemory,
  exportData,
  getUserId,
  importProfile,
  listCheckIns,
  listMemories,
  updateMemory,
} from "./api";
import { colors } from "./theme";

const LABELS: Record<string, string> = {
  identity: "Identity",
  professional_experience: "Professional experience",
  resume_accomplishments: "Resume and accomplishments",
  career_goals: "Career goals",
  job_applications: "Job applications",
  interviews: "Interviews",
  relationships: "Professional relationships",
  financial: "Financial",
  business_opportunities: "Business opportunities",
  health_fitness: "Health and fitness",
  family_commitments: "Family and commitments",
  technology_preferences: "Technology preferences",
  active_projects: "Active projects",
  communication_preferences: "Communication preferences",
  decisions_lessons: "Decisions and lessons",
  long_term_ambitions: "Long-term ambitions",
  tasks_deadlines: "Tasks and deadlines",
  documents_research: "Documents and research",
  personal_preferences: "Personal preferences",
  conversation_history: "Conversation history",
};

export default function MemoriesScreen() {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [userId, setUserId] = useState<string | null>(null);
  const [checkIns, setCheckIns] = useState<CheckIn[]>([]);
  const [importing, setImporting] = useState(false);
  const [profileText, setProfileText] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ms, cs] = await Promise.all([listMemories(showHistory), listCheckIns()]);
      setMemories(ms);
      setCheckIns(cs);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [showHistory]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    getUserId().then(setUserId).catch(() => {});
  }, []);

  const sections = useMemo(() => {
    const groups = new Map<string, Memory[]>();
    for (const m of memories) groups.set(m.category, [...(groups.get(m.category) ?? []), m]);
    return Object.keys(LABELS)
      .filter((c) => groups.has(c))
      .map((c) => ({ title: LABELS[c], data: groups.get(c)! }));
  }, [memories]);

  async function save(id: string) {
    const content = draft.trim();
    if (!content) return;
    try {
      const updated = await updateMemory(id, { content });
      setMemories((ms) => ms.map((m) => (m.id === id ? updated : m)));
      setEditing(null);
    } catch (e) {
      Alert.alert("Couldn't save", (e as Error).message);
    }
  }

  function confirmDelete(m: Memory) {
    Alert.alert("Delete this memory?", m.content, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteMemory(m.id);
            setMemories((ms) => ms.filter((x) => x.id !== m.id));
          } catch (e) {
            Alert.alert("Couldn't delete", (e as Error).message);
          }
        },
      },
    ]);
  }

  async function onCancelCheckIn(c: CheckIn) {
    try {
      await cancelCheckIn(c.id);
      setCheckIns((cs) => cs.filter((x) => x.id !== c.id));
    } catch (e) {
      Alert.alert("Couldn't cancel", (e as Error).message);
    }
  }

  async function onImport() {
    try {
      await importProfile(profileText);
      setImporting(false);
      setProfileText("");
      Alert.alert("Importing", "Lex is reading your profile. Pull down to refresh in about two minutes.");
    } catch (e) {
      Alert.alert("Import failed", (e as Error).message);
    }
  }

  async function onExport() {
    try {
      await Share.share({ message: await exportData(), title: "Lex data export" });
    } catch (e) {
      Alert.alert("Export failed", (e as Error).message);
    }
  }

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.toolbar}>
        <View style={styles.row}>
          <Switch value={showHistory} onValueChange={setShowHistory} />
          <Text style={styles.toolbarText}>Show history</Text>
        </View>
        <View style={styles.row}>
          <Pressable onPress={() => setImporting((v) => !v)}>
            <Text style={styles.link}>Import</Text>
          </Pressable>
          <Pressable onPress={onExport} style={{ marginLeft: 16 }}>
            <Text style={styles.link}>Export</Text>
          </Pressable>
        </View>
      </View>
      {importing && (
        <View style={[styles.card, { marginHorizontal: 16 }]}>
          <Text style={styles.meta}>Paste your profile. Lex turns it into individual memories.</Text>
          <TextInput
            style={[styles.input, { minHeight: 140, marginTop: 8 }]}
            value={profileText}
            onChangeText={setProfileText}
            multiline
            placeholder="Paste profile text"
          />
          <View style={styles.actions}>
            <Pressable onPress={() => setImporting(false)}>
              <Text style={styles.muted}>Cancel</Text>
            </Pressable>
            <Pressable onPress={onImport} disabled={profileText.trim().length < 20}>
              <Text style={styles.link}>Import</Text>
            </Pressable>
          </View>
        </View>
      )}
      {error && <Text style={styles.error}>{error}</Text>}
      {loading && !memories.length ? (
        <ActivityIndicator style={{ flex: 1 }} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(m) => m.id}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            checkIns.length ? (
              <View>
                <Text style={styles.section}>Upcoming check-ins</Text>
                {checkIns.map((c) => (
                  <View key={c.id} style={styles.card}>
                    <Text style={styles.content}>{c.topic}</Text>
                    <View style={styles.actions}>
                      <Text style={[styles.meta, { flex: 1 }]}>
                        {new Date(c.send_at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </Text>
                      <Pressable onPress={() => onCancelCheckIn(c)}>
                        <Text style={styles.danger}>Cancel</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <Text style={styles.empty}>
              Nothing yet. Lex learns as you chat, or tap Import to paste your profile.
            </Text>
          }
          ListFooterComponent={
            userId ? (
              <Text selectable style={styles.userId}>
                Your user ID (for profile import): {userId}
              </Text>
            ) : undefined
          }
          renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
          renderItem={({ item: m }) => (
            <View style={[styles.card, m.status === "historical" && styles.historical]}>
              {editing === m.id ? (
                <>
                  <TextInput style={styles.input} value={draft} onChangeText={setDraft} multiline autoFocus />
                  <View style={styles.actions}>
                    <Pressable onPress={() => setEditing(null)}>
                      <Text style={styles.muted}>Cancel</Text>
                    </Pressable>
                    <Pressable onPress={() => save(m.id)}>
                      <Text style={styles.link}>Save</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.content}>{m.content}</Text>
                  <Text style={styles.meta}>
                    {[
                      m.confidence,
                      `${m.sensitivity} sensitivity`,
                      m.status === "historical" ? "historical" : null,
                      `updated ${m.updated_at.slice(0, 10)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {m.next_actions.length > 0 && (
                    <Text style={styles.meta}>Next: {m.next_actions.join("; ")}</Text>
                  )}
                  <View style={styles.actions}>
                    <Pressable
                      onPress={() => {
                        setEditing(m.id);
                        setDraft(m.content);
                      }}
                    >
                      <Text style={styles.link}>Correct</Text>
                    </Pressable>
                    <Pressable onPress={() => confirmDelete(m)}>
                      <Text style={styles.danger}>Delete</Text>
                    </Pressable>
                  </View>
                </>
              )}
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  toolbarText: { color: colors.ink, fontSize: 15 },
  list: { paddingHorizontal: 16, paddingBottom: 32 },
  section: { fontSize: 13, fontWeight: "700", color: colors.muted, textTransform: "uppercase", marginTop: 16, marginBottom: 6 },
  card: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 12, marginBottom: 8 },
  historical: { opacity: 0.55 },
  content: { fontSize: 15, lineHeight: 21, color: colors.ink },
  meta: { fontSize: 12, color: colors.muted, marginTop: 6 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 20, marginTop: 8 },
  link: { color: colors.accent, fontWeight: "600", fontSize: 15 },
  danger: { color: colors.danger, fontWeight: "600", fontSize: 15 },
  muted: { color: colors.muted, fontSize: 15 },
  input: { fontSize: 15, color: colors.ink, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 8, minHeight: 60 },
  empty: { textAlign: "center", color: colors.muted, marginTop: 48, paddingHorizontal: 24, lineHeight: 21 },
  error: { color: colors.danger, textAlign: "center", paddingBottom: 8 },
  userId: { fontSize: 11, color: colors.muted, textAlign: "center", marginTop: 24 },
});
