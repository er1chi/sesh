export const options: string[] = ["settings"];
export const opts = {
  settings: {
    key: "0",
  },
};

export interface UserSettings {
  theme: string;
  settings: boolean;
}

export interface InteractiveDialogState {
  isDirty: boolean;
}
