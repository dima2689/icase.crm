import {
  Button,
  Card,
  createTheme,
  Drawer,
  Modal,
  NumberInput,
  Paper,
  Select,
  TextInput,
} from '@mantine/core';

export const crmTheme = createTheme({
  primaryColor: 'blue',
  defaultRadius: 'md',
  fontFamily: 'Montserrat, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  fontFamilyMonospace: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  headings: {
    fontFamily: 'Montserrat, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    fontWeight: '700',
  },
  components: {
    Paper: Paper.extend({
      defaultProps: {
        radius: 'md',
        bg: '#FFFFFF',
      },
      styles: {
        root: {
          border: '1px solid #E2E8F0',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        },
      },
    }),
    Card: Card.extend({
      defaultProps: {
        radius: 'md',
        bg: '#FFFFFF',
      },
      styles: {
        root: {
          border: '1px solid #E2E8F0',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        },
      },
    }),
    Modal: Modal.extend({
      defaultProps: {
        radius: 'md',
        overlayProps: { backgroundOpacity: 0.35, blur: 2 },
      },
    }),
    Drawer: Drawer.extend({
      defaultProps: {
        overlayProps: { backgroundOpacity: 0.3, blur: 2 },
      },
    }),
    Button: Button.extend({
      defaultProps: { radius: 'md' },
    }),
    TextInput: TextInput.extend({
      defaultProps: { radius: 'md' },
    }),
    NumberInput: NumberInput.extend({
      defaultProps: { radius: 'md' },
    }),
    Select: Select.extend({
      defaultProps: { radius: 'md' },
    }),
  },
});
