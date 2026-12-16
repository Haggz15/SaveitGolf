import { Text } from 'react-native';

// Shared by the back of the scorecard and the score entry screens.

// Over-par scores on the back: the app's red is too dark to read on navy at
// these sizes.
export const OVER_PAR_RED = '#ff6b6b';

// Text on the back ignores the system font size: it's part of a picture.
export function CardText(props) {
  return <Text allowFontScaling={false} {...props} />;
}
