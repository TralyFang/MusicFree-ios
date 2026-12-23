import AppBar from "@/components/base/appBar";
import Input from "@/components/base/input";
import StatusBar from "@/components/base/statusBar";
import ThemeText from "@/components/base/themeText";
import VerticalSafeAreaView from "@/components/base/verticalSafeAreaView";
import MusicBar from "@/components/musicBar";
import globalStyle from "@/constants/globalStyle";
import { fontSizeConst } from "@/constants/uiConst";
import { useI18N } from "@/core/i18n";
import { useParams } from "@/core/router";
import useColors from "@/hooks/useColors";
import { getSmartFilterOptions, smartSearchMusic } from "@/utils/smartSearch";
import PersistStatus from "@/utils/persistStatus";
import rpx from "@/utils/rpx";
import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import SearchResult from "./searchResult";

const MAX_HISTORY = 10;

function appendHistory(query: string) {
    const trimmed = query.trim();
    if (!trimmed) {
        return;
    }
    const history = PersistStatus.get("searchMusicList.history") ?? [];
    const next = [trimmed, ...history.filter(_ => _ !== trimmed)].slice(
        0,
        MAX_HISTORY,
    );
    PersistStatus.set("searchMusicList.history", next);
    return next;
}

export default function SearchMusicList() {
    const { musicList, musicSheet, smart } =
        useParams<"search-music-list">();
    const [query, setQuery] = useState("");
    const [history, setHistory] = useState<string[]>(
        () => PersistStatus.get("searchMusicList.history") ?? [],
    );

    const colors = useColors();
    const { t } = useI18N();

    const list = useMemo(() => musicList ?? [], [musicList]);
    const result = useMemo(
        () => smartSearchMusic(query, list),
        [query, list],
    );
    const filterOptions = useMemo(
        () => (smart ? getSmartFilterOptions(list) : null),
        [smart, list],
    );

    const applyQuery = (text: string, record = true) => {
        setQuery(text);
        if (record && text.trim()) {
            setHistory(appendHistory(text) ?? history);
        }
    };

    const clearHistory = () => {
        PersistStatus.set("searchMusicList.history", undefined);
        setHistory([]);
    };

    const renderChips = (
        items: Array<{ label: string; count: number }>,
        prefix: string,
    ) =>
        items.slice(0, 20).map(item => (
            <Pressable
                key={`${prefix}-${item.label}`}
                style={[
                    styles.chip,
                    { backgroundColor: colors.placeholder },
                ]}
                onPress={() => applyQuery(item.label)}>
                <ThemeText
                    fontSize="description"
                    numberOfLines={1}
                    fontColor="text">
                    {item.label}
                    <ThemeText
                        fontSize="tag"
                        fontColor="textSecondary">
                        {`  ${item.count}`}
                    </ThemeText>
                </ThemeText>
            </Pressable>
        ));

    const showPanel =
        smart &&
        filterOptions &&
        (history.length > 0 ||
            filterOptions.folders.length > 0 ||
            filterOptions.albums.length > 0);

    return (
        <VerticalSafeAreaView style={globalStyle.fwflex1}>
            <StatusBar />
            <AppBar>
                <Input
                    style={style.searchBar}
                    fontColor={colors.appBarText}
                    placeholder={
                        smart
                            ? t("searchMusicList.smartPlaceHolder")
                            : t("searchMusicList.searchPlaceHolder")
                    }
                    accessible
                    autoFocus
                    accessibilityLabel="搜索框"
                    accessibilityHint={t("searchMusicList.searchLabel.a11y")}
                    value={query}
                    onChangeText={text => setQuery(text)}
                    onSubmitEditing={e =>
                        applyQuery(e.nativeEvent.text)
                    }
                />
            </AppBar>
            {showPanel && filterOptions ? (
                <ScrollView
                    style={styles.panel}
                    contentContainerStyle={styles.panelContent}>
                    {history.length ? (
                        <View style={styles.section}>
                            <View style={styles.sectionHeader}>
                                <ThemeText
                                    fontSize="description"
                                    fontWeight="semibold"
                                    fontColor="textSecondary">
                                    {t("searchMusicList.history")}
                                </ThemeText>
                                <Pressable onPress={clearHistory}>
                                    <ThemeText
                                        fontSize="description"
                                        fontColor="textSecondary">
                                        {t("searchMusicList.clearHistory")}
                                    </ThemeText>
                                </Pressable>
                            </View>
                            <View style={styles.chipContainer}>
                                {history.map(item => (
                                    <Pressable
                                        key={item}
                                        style={[
                                            styles.chip,
                                            { backgroundColor: colors.placeholder },
                                        ]}
                                        onPress={() => applyQuery(item, false)}>
                                        <ThemeText
                                            fontSize="description"
                                            numberOfLines={1}>
                                            {item}
                                        </ThemeText>
                                    </Pressable>
                                ))}
                            </View>
                        </View>
                    ) : null}
                    {filterOptions.folders.length ? (
                        <View style={styles.section}>
                            <ThemeText
                                fontSize="description"
                                fontWeight="semibold"
                                fontColor="textSecondary">
                                {t("localMusic.tabFolder")}
                            </ThemeText>
                            <View style={styles.chipContainer}>
                                {renderChips(filterOptions.folders, "folder")}
                            </View>
                        </View>
                    ) : null}
                    {filterOptions.albums.length ? (
                        <View style={styles.section}>
                            <ThemeText
                                fontSize="description"
                                fontWeight="semibold"
                                fontColor="textSecondary">
                                {t("localMusic.tabAlbum")}
                            </ThemeText>
                            <View style={styles.chipContainer}>
                                {renderChips(filterOptions.albums, "album")}
                            </View>
                        </View>
                    ) : null}
                </ScrollView>
            ) : null}
            <SearchResult
                result={result}
                musicSheet={musicSheet}
                emptyText={
                    query.trim() ? t("searchMusicList.noResult") : undefined
                }
            />
            <MusicBar />
        </VerticalSafeAreaView>
    );
}

const style = StyleSheet.create({
    appbar: {
        shadowColor: "transparent",
        backgroundColor: "#2b333eaa",
    },
    searchBar: {
        minWidth: rpx(375),
        flex: 1,
        borderRadius: rpx(64),
        height: rpx(64),
        fontSize: rpx(32),
    },
    input: {
        padding: 0,
        color: "#666666",
        height: rpx(64),
        fontSize: fontSizeConst.subTitle,
        textAlignVertical: "center",
        includeFontPadding: false,
    },
});

const styles = StyleSheet.create({
    panel: {
        maxHeight: rpx(400),
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    panelContent: {
        paddingHorizontal: rpx(24),
        paddingVertical: rpx(16),
    },
    section: {
        marginBottom: rpx(20),
    },
    sectionHeader: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: rpx(12),
    },
    chipContainer: {
        flexDirection: "row",
        flexWrap: "wrap",
        marginTop: rpx(12),
    },
    chip: {
        paddingHorizontal: rpx(20),
        paddingVertical: rpx(10),
        borderRadius: rpx(24),
        marginRight: rpx(12),
        marginBottom: rpx(12),
        maxWidth: rpx(400),
    },
});
