import React from "react";
import { FlashList } from "@shopify/flash-list";
import { Pressable, StyleSheet, View } from "react-native";
import Empty from "@/components/base/empty";
import Icon from "@/components/base/icon";
import ThemeText from "@/components/base/themeText";
import rpx from "@/utils/rpx";
import useColors from "@/hooks/useColors";
import { useI18N } from "@/core/i18n";
import type {
    ILocalMusicGroup,
    LocalMusicGroupBy,
} from "@/core/localMusicSheet";

interface ILocalMusicGroupListProps {
    groups: ILocalMusicGroup[];
    groupBy: LocalMusicGroupBy;
    onPress: (group: ILocalMusicGroup) => void;
}

export default function LocalMusicGroupList(
    props: ILocalMusicGroupListProps,
) {
    const { groups, groupBy, onPress } = props;
    const colors = useColors();
    const { t } = useI18N();

    return (
        <FlashList
            estimatedItemSize={rpx(132)}
            data={groups}
            keyExtractor={item => item.key}
            ListEmptyComponent={<Empty />}
            renderItem={({ item }) => (
                <Pressable
                    style={styles.item}
                    onPress={() => onPress(item)}>
                    <View
                        style={[
                            styles.iconBox,
                            { backgroundColor: colors.placeholder },
                        ]}>
                        <Icon
                            name={
                                groupBy === "folder"
                                    ? "folder-music-outline"
                                    : "album-outline"
                            }
                            size={rpx(44)}
                            color={colors.primary}
                        />
                    </View>
                    <View style={styles.content}>
                        <ThemeText
                            fontSize="content"
                            fontWeight="medium"
                            numberOfLines={1}>
                            {item.title}
                        </ThemeText>
                        <ThemeText
                            fontSize="description"
                            fontColor="textSecondary"
                            numberOfLines={1}>
                            {item.subtitle ? `${item.subtitle} · ` : ""}
                            {t("localMusic.songCount", {
                                count: item.musicList.length,
                            })}
                        </ThemeText>
                    </View>
                    <ThemeText
                        fontSize="description"
                        fontColor="textSecondary">
                        {item.musicList.length}
                    </ThemeText>
                </Pressable>
            )}
        />
    );
}

const styles = StyleSheet.create({
    item: {
        height: rpx(132),
        paddingHorizontal: rpx(24),
        flexDirection: "row",
        alignItems: "center",
    },
    iconBox: {
        width: rpx(84),
        height: rpx(84),
        borderRadius: rpx(16),
        justifyContent: "center",
        alignItems: "center",
        marginRight: rpx(24),
    },
    content: {
        flex: 1,
        justifyContent: "center",
    },
});
