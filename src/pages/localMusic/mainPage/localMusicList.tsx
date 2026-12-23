import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import IconButton from "@/components/base/iconButton";
import MusicList from "@/components/musicList";
import ThemeText from "@/components/base/themeText";
import LocalMusicSheet, {
    ILocalMusicGroup,
    LocalMusicGroupBy,
} from "@/core/localMusicSheet";
import { localMusicSheetId, localPluginPlatform, RequestStateCode } from "@/constants/commonConst";
import HorizontalSafeAreaView from "@/components/base/horizontalSafeAreaView.tsx";
import globalStyle from "@/constants/globalStyle";
import { useI18N } from "@/core/i18n";
import useColors from "@/hooks/useColors";
import rpx from "@/utils/rpx";
import LocalMusicGroupList from "./localMusicGroupList";

type ILocalViewMode = "all" | LocalMusicGroupBy;

export default function LocalMusicList() {
    const musicList = LocalMusicSheet.useMusicList();
    const { t } = useI18N();
    const colors = useColors();
    const [viewMode, setViewMode] = useState<ILocalViewMode>("folder");
    const [selectedGroup, setSelectedGroup] = useState<ILocalMusicGroup | null>(
        null,
    );

    const groups = useMemo(
        () =>
            viewMode === "all"
                ? []
                : LocalMusicSheet.getLocalMusicGroups(musicList, viewMode),
        [musicList, viewMode],
    );

    const tabs: Array<{ key: ILocalViewMode; title: string }> = [
        { key: "all", title: t("localMusic.tabAll") },
        { key: "folder", title: t("localMusic.tabFolder") },
        { key: "album", title: t("localMusic.tabAlbum") },
    ];

    const changeViewMode = (mode: ILocalViewMode) => {
        setViewMode(mode);
        setSelectedGroup(null);
    };

    const renderMusicList = (list: IMusic.IMusicItem[], title?: string) => (
        <MusicList
            musicList={list}
            showIndex
            state={RequestStateCode.IDLE}
            musicSheet={{
                id: localMusicSheetId,
                title: title ?? t("common.local"),
                platform: localPluginPlatform,
                musicList: list,
            }}
        />
    );

    return (
        <HorizontalSafeAreaView style={globalStyle.flex1}>
            <View
                style={[
                    styles.tabs,
                    {
                        backgroundColor: colors.background,
                        borderBottomColor: colors.divider,
                    },
                ]}>
                {tabs.map(tab => {
                    const active = viewMode === tab.key;
                    return (
                        <Pressable
                            key={tab.key}
                            style={styles.tab}
                            onPress={() => changeViewMode(tab.key)}>
                            <ThemeText
                                fontSize="subTitle"
                                fontWeight={active ? "semibold" : "regular"}
                                fontColor={active ? "primary" : "textSecondary"}>
                                {tab.title}
                            </ThemeText>
                            {active ? (
                                <View
                                    style={[
                                        styles.tabIndicator,
                                        { backgroundColor: colors.primary },
                                    ]}
                                />
                            ) : null}
                        </Pressable>
                    );
                })}
            </View>
            {selectedGroup ? (
                <View style={globalStyle.flex1}>
                    <View
                        style={[
                            styles.groupHeader,
                            { borderBottomColor: colors.divider },
                        ]}>
                        <IconButton
                            name="arrow-left"
                            sizeType="normal"
                            onPress={() => setSelectedGroup(null)}
                            style={styles.backButton}
                        />
                        <View style={styles.groupTitle}>
                            <ThemeText
                                fontSize="content"
                                fontWeight="semibold"
                                numberOfLines={1}>
                                {selectedGroup.title}
                            </ThemeText>
                            <ThemeText
                                fontSize="description"
                                fontColor="textSecondary">
                                {t("localMusic.songCount", {
                                    count: selectedGroup.musicList.length,
                                })}
                            </ThemeText>
                        </View>
                    </View>
                    {renderMusicList(selectedGroup.musicList, selectedGroup.title)}
                </View>
            ) : viewMode === "all" ? (
                renderMusicList(musicList)
            ) : (
                <LocalMusicGroupList
                    groups={groups}
                    groupBy={viewMode}
                    onPress={setSelectedGroup}
                />
            )}
        </HorizontalSafeAreaView>
    );
}

const styles = StyleSheet.create({
    tabs: {
        height: rpx(88),
        flexDirection: "row",
        alignItems: "center",
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    tab: {
        flex: 1,
        height: "100%",
        justifyContent: "center",
        alignItems: "center",
    },
    tabIndicator: {
        position: "absolute",
        bottom: 0,
        width: rpx(56),
        height: rpx(4),
        borderRadius: rpx(2),
    },
    groupHeader: {
        height: rpx(96),
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: rpx(16),
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    backButton: {
        marginRight: rpx(12),
    },
    groupTitle: {
        flex: 1,
        justifyContent: "center",
    },
});
