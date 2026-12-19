import { useCallback, useEffect, useState } from "react";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { FormTextInput } from "@/components/ui/form-field";
import { Switch } from "@/components/ui/switch";
import { parseTerminalScrollbackLines, useAppSettings } from "@/hooks/use-settings";

export function TerminalSection() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const [scrollbackValue, setScrollbackValue] = useState(String(settings.terminalScrollbackLines));

  const handleConfirmCloseChange = useCallback(
    (confirmTerminalClose: boolean) => void updateSettings({ confirmTerminalClose }),
    [updateSettings],
  );

  const handleChangeText = useCallback((value: string) => {
    setScrollbackValue(value.replace(/[^\d]/g, ""));
  }, []);

  const commitScrollback = useCallback(() => {
    const nextValue =
      parseTerminalScrollbackLines(scrollbackValue) ?? settings.terminalScrollbackLines;
    setScrollbackValue(String(nextValue));
    if (nextValue !== settings.terminalScrollbackLines) {
      void updateSettings({ terminalScrollbackLines: nextValue });
    }
  }, [scrollbackValue, settings.terminalScrollbackLines, updateSettings]);

  useEffect(() => {
    setScrollbackValue(String(settings.terminalScrollbackLines));
  }, [settings.terminalScrollbackLines]);

  return (
    <SettingsSection title={t("settings.sections.terminal")}>
      <SettingsCard>
        <SettingsRow
          label={t("settings.general.confirmTerminalClose.label")}
          hint={t("settings.general.confirmTerminalClose.description")}
        >
          <Switch
            value={settings.confirmTerminalClose}
            onValueChange={handleConfirmCloseChange}
            accessibilityLabel={t("settings.general.confirmTerminalClose.label")}
            testID="confirm-terminal-close-toggle"
          />
        </SettingsRow>
        <SettingsRow
          label={t("settings.general.terminalScrollback.label")}
          hint={t("settings.general.terminalScrollback.description")}
        >
          <FormTextInput
            initialValue={scrollbackValue}
            onChangeText={handleChangeText}
            onBlur={commitScrollback}
            onSubmitEditing={commitScrollback}
            keyboardType="number-pad"
            inputMode="numeric"
            selectTextOnFocus
            frameStyle={styles.scrollbackFrame}
            inputStyle={styles.scrollbackInput}
            accessibilityLabel={t("settings.general.terminalScrollback.accessibilityLabel")}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}

const styles = StyleSheet.create({
  scrollbackFrame: {
    width: 112,
  },
  scrollbackInput: {
    textAlign: "right",
  },
});
