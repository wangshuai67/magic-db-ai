type ConnectionTestErrorFields = {
  message?: unknown
  text?: unknown
}

type ConnectionTestResponse = ConnectionTestErrorFields & {
  httpStatus: number
  businessCode: unknown
}

const KNOWN_ENVIRONMENT_ERRORS: Record<string, RegExp> = {
  Hive: /org\.apache\.thrift\.protocol\.TProtocol|ClassNotFoundException/i,
  openGauss: /FATAL:\s*The account has been locked|Invalid username\/password,\s*login denied/i,
}

export function isKnownEnvironmentBlocked(
  dbType: string,
  response: ConnectionTestResponse,
): boolean {
  if (response.httpStatus !== 200 || response.businessCode !== 500) return false

  const knownError = KNOWN_ENVIRONMENT_ERRORS[dbType]
  if (!knownError) return false

  const responseText = [response.message, response.text]
    .filter((value): value is string => typeof value === 'string')
    .join('\n')
  return knownError.test(responseText)
}
