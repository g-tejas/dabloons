import { Stack } from 'expo-router';

import { AppColors } from '@/constants/theme';

export default function AccountsLayout() {
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: AppColors.background },
        headerShown: false,
      }}
    />
  );
}
