// Returns the result of 'generateValidSiret'.
export function generateValidSiret(): string {
  let digits = '';
  for (let i = 0; i < 13; i++) {
    digits += Math.floor(Math.random() * 10);
  }

  const checkDigit = calculateLuhnCheckDigit(digits);
  return digits + checkDigit;
}

// Returns the result of 'calculateLuhnCheckDigit'.
function calculateLuhnCheckDigit(number: string): number {
  let sum = 0;
  let shouldDouble = true;

  for (let i = number.length - 1; i >= 0; i--) {
    let digit = parseInt(number[i], 10);

    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }

    sum += digit;
    shouldDouble = !shouldDouble;
  }

  return (10 - (sum % 10)) % 10;
}
