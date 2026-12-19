/* Base de référence intégrée : clubs (Ligue 1 & C1), stades, entraîneurs, compétitions.
   Complétée par des liens vers les sites officiels pour vérification. */
const REFERENCE = {
  competitions: [
    { name: 'Ligue 1', org: 'LFP', url: 'https://www.ligue1.fr' },
    { name: 'Ligue des Champions', org: 'UEFA', url: 'https://www.uefa.com/uefachampionsleague/' },
    { name: 'Ligue Europa', org: 'UEFA', url: 'https://www.uefa.com/uefaeuropaleague/' },
    { name: 'Coupe de France', org: 'FFF', url: 'https://www.fff.fr' },
    { name: 'Trophée des Champions', org: 'LFP', url: 'https://www.ligue1.fr' },
    { name: 'Ligue 2', org: 'LFP', url: 'https://www.ligue2.fr' },
    { name: 'Équipe de France', org: 'FFF', url: 'https://www.equipe.fr' },
  ],
  teams: [
    { name: 'Paris SG', aliases: ['psg', 'paris saint-germain', 'paris'], stadium: 'Parc des Princes', city: 'Paris', coach: 'Luis Enrique', color: '#004170', site: 'https://www.psg.fr' },
    { name: 'Olympique de Marseille', aliases: ['om', 'marseille'], stadium: 'Orange Vélodrome', city: 'Marseille', coach: 'Roberto De Zerbi', color: '#2FAEE0', site: 'https://www.om.fr' },
    { name: 'AS Monaco', aliases: ['monaco', 'asm'], stadium: 'Stade Louis II', city: 'Monaco', coach: 'Adi Hütter', color: '#E63312', site: 'https://www.asm-fc.com' },
    { name: 'LOSC Lille', aliases: ['lille', 'losc'], stadium: 'Stade Pierre-Mauroy', city: 'Villeneuve-d\'Ascq', coach: 'Bruno Génésio', color: '#E01E13', site: 'https://www.losc.fr' },
    { name: 'Olympique Lyonnais', aliases: ['ol', 'lyon'], stadium: 'Groupama Stadium', city: 'Décines-Charpieu', coach: 'Paulo Fonseca', color: '#DA001A', site: 'https://www.ol.fr' },
    { name: 'OGC Nice', aliases: ['nice'], stadium: 'Allianz Riviera', city: 'Nice', coach: 'Franck Haise', color: '#E30613', site: 'https://www.ogcnice.com' },
    { name: 'RC Lens', aliases: ['lens'], stadium: 'Stade Bollaert-Delelis', city: 'Lens', coach: 'Will Still', color: '#FFD100', site: 'https://www.rclens.fr' },
    { name: 'Stade Rennais', aliases: ['rennes', 'sRFC'], stadium: 'Roazhon Park', city: 'Rennes', coach: 'Habib Beye', color: '#E2001A', site: 'https://www.staderennaisfc.com' },
    { name: 'RC Strasbourg', aliases: ['strasbourg', 'rcsa'], stadium: 'Stade de la Meinau', city: 'Strasbourg', coach: 'Liam Rosenior', color: '#0069B4', site: 'https://www.rcstrasbourgalsace.fr' },
    { name: 'FC Nantes', aliases: ['nantes'], stadium: 'Stade de la Beaujoire', city: 'Nantes', coach: 'Luís Castro', color: '#FFE500', site: 'https://www.fcnantes.com' },
    { name: 'Toulouse FC', aliases: ['toulouse', 'tfc'], stadium: 'Stadium de Toulouse', city: 'Toulouse', coach: 'Carlos Martínez Novell', color: '#6C2D82', site: 'https://www.toulousefc.com' },
    { name: 'Stade Brestois 29', aliases: ['brest'], stadium: 'Stade Francis-Le Blé', city: 'Brest', coach: 'Éric Roy', color: '#E30613', site: 'https://www.sb29.bzh' },
    { name: 'AJ Auxerre', aliases: ['auxerre'], stadium: 'Stade de l\'Abbé-Deschamps', city: 'Auxerre', coach: 'Cédric Daury', color: '#0055A4', site: 'https://www.aja.fr' },
    { name: 'Angers SCO', aliases: ['angers'], stadium: 'Stade Raymond Kopa', city: 'Angers', coach: 'Alexandre Dujeux', color: '#1A1A1A', site: 'https://www.sco-angers.fr' },
    { name: 'Le Havre AC', aliases: ['le havre', 'hac'], stadium: 'Stade Océane', city: 'Le Havre', coach: 'Luka Perrin', color: '#005BBB', site: 'https://www.lehavreac.fr' },
    { name: 'FC Metz', aliases: ['metz'], stadium: 'Stade Saint-Symphorien', city: 'Metz', coach: 'Stéphane Régnier', color: '#7A1F2B', site: 'https://www.fcmetz.com' },
    { name: 'FC Lorient', aliases: ['lorient'], stadium: 'Stade du Moustoir', city: 'Lorient', coach: 'Julien Stéphan', color: '#F26522', site: 'https://www.fclorient.net' },
    { name: 'Paris FC', aliases: ['paris fc'], stadium: 'Stade Sébastien Charléty', city: 'Paris', coach: 'Thierry Laurey', color: '#0033A0', site: 'https://www.parisfc.fr' },
    { name: 'Real Madrid', aliases: ['real', 'rm'], stadium: 'Santiago Bernabéu', city: 'Madrid', coach: 'Xabi Alonso', color: '#FEBE10', site: 'https://www.realmadrid.com' },
    { name: 'FC Barcelone', aliases: ['barca', 'barcelone'], stadium: 'Spotify Camp Nou', city: 'Barcelone', coach: 'Hansi Flick', color: '#A50044', site: 'https://www.fcbarcelona.com' },
    { name: 'Manchester City', aliases: ['man city', 'city'], stadium: 'Etihad Stadium', city: 'Manchester', coach: 'Pep Guardiola', color: '#6CABDD', site: 'https://www.mancity.com' },
    { name: 'Liverpool FC', aliases: ['liverpool'], stadium: 'Anfield', city: 'Liverpool', coach: 'Arne Slot', color: '#C8102E', site: 'https://www.liverpool.com' },
    { name: 'Bayern Munich', aliases: ['bayern'], stadium: 'Allianz Arena', city: 'Munich', coach: 'Vincent Kompany', color: '#DC052D', site: 'https://fcbayern.com' },
    { name: 'Inter Milan', aliases: ['inter'], stadium: 'San Siro', city: 'Milan', coach: 'Simone Inzaghi', color: '#0068A8', site: 'https://www.inter.it' },
    { name: 'Juventus', aliases: ['juve'], stadium: 'Allianz Stadium', city: 'Turin', coach: 'Thiago Motta', color: '#000000', site: 'https://www.juventus.com' },
    { name: 'Arsenal FC', aliases: ['arsenal'], stadium: 'Emirates Stadium', city: 'Londres', coach: 'Mikel Arteta', color: '#EF0107', site: 'https://www.arsenal.com' },
    { name: 'Chelsea FC', aliases: ['chelsea'], stadium: 'Stamford Bridge', city: 'Londres', coach: ' Enzo Maresca', color: '#034694', site: 'https://www.chelseafc.com' },
    { name: 'Équipe de France', aliases: ['edf', 'bleus', 'france'], stadium: 'Stade de France', city: 'Saint-Denis', coach: 'Didier Deschamps', color: '#002654', site: 'https://www.equipe.fr' },
  ],
  extraSources: [
    { name: "L'Équipe (résultats & compos)", url: 'https://www.lequipe.fr/Football/' },
    { name: 'FFF — Fédération', url: 'https://www.fff.fr' },
    { name: 'LFP — Ligue de Football Professionnel', url: 'https://www.ligue1.fr' },
    { name: 'UEFA', url: 'https://www.uefa.com' },
    { name: 'FotMob', url: 'https://www.fotmob.com' },
    { name: 'Flashscore', url: 'https://www.flashscore.fr' },
  ],
};

function normalizeStr(s) {
  return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function findTeam(name) {
  const n = normalizeStr(name);
  if (!n) return null;
  return REFERENCE.teams.find(t =>
    normalizeStr(t.name) === n || t.aliases.some(a => normalizeStr(a) === n) || normalizeStr(t.name).includes(n) || n.includes(normalizeStr(t.name))
  ) || null;
}
