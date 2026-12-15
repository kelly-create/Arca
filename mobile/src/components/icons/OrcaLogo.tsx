import Svg, { Path } from 'react-native-svg'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

type Props = {
  size?: number
  color?: string
}

export function OrcaLogo({ size = 24, color: colorProp }: Props) {
  const colors = useMobileColors()
  const color = colorProp ?? colors.textPrimary
  return (
    <Svg width={size} height={size} viewBox="0 0 256 256">
      <Path fill={color} d="M128 52 L193 198 H164 L128 110 L92 198 H63 Z" />
      <Path fill="#3a80f6" d="M104 142 H160 L150 164 H94 Z" />
    </Svg>
  )
}
