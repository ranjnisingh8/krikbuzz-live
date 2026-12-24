// The two fictional teams. Any resemblance to real players is accidental.
// Ratings run from 0 to 100. They only matter relative to the average for the same batting
// position, or the average bowler, in the match (see simulator.ts).

export interface Player {
  id: string;
  name: string;
  batting: number;
  bowling: number;
  /** Null for players who do not bowl. */
  bowlingType: 'pace' | 'spin' | null;
  keeper?: true;
}

export interface Team {
  id: string;
  name: string;
  colour: string;
  /** In batting order. */
  players: Player[];
}

const bat = (id: string, name: string, batting: number): Player => ({
  id, name, batting, bowling: 10, bowlingType: null,
});
const bowl = (
  id: string, name: string, batting: number, bowling: number, bowlingType: 'pace' | 'spin',
): Player => ({ id, name, batting, bowling, bowlingType });

export const COMETS: Team = {
  id: 'COM',
  name: 'Deccan Comets',
  colour: '#35D0AE',
  players: [
    bat('p11', 'R. Rao', 84),
    bat('p12', 'V. Kulkarni', 72),
    bat('p13', 'I. Farooqui', 80),
    bat('p14', 'A. Sen', 76),
    { ...bat('p15', 'D. Menon', 66), keeper: true },
    bowl('p16', 'S. Bhosale', 64, 58, 'pace'),
    bowl('p17', 'T. Lobo', 48, 66, 'spin'),
    bowl('p18', 'N. Gowda', 36, 74, 'pace'),
    bowl('p19', 'H. Qureshi', 22, 70, 'spin'),
    bowl('p20', 'P. Yadgir', 16, 82, 'pace'),
    bowl('p21', 'J. Reddiar', 8, 72, 'pace'),
  ],
};

export const TIDES: Team = {
  id: 'TID',
  name: 'Malabar Tides',
  colour: '#B39BFF',
  players: [
    bat('p22', 'M. Thampan', 78),
    { ...bat('p23', 'Z. Koya', 78), keeper: true },
    bat('p24', 'B. Varrier', 86),
    bat('p25', 'E. Cherian', 70),
    bat('p26', 'O. Shenoy', 68),
    bowl('p27', 'K. Nair', 60, 64, 'spin'),
    bowl('p28', 'F. Marakkar', 52, 60, 'pace'),
    bowl('p29', 'G. Pillai', 32, 72, 'spin'),
    bowl('p30', 'L. Kurup', 24, 78, 'pace'),
    bowl('p31', 'W. Dcruz', 14, 80, 'pace'),
    bowl('p32', 'C. Panicker', 10, 68, 'pace'),
  ],
};
