const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const axios = require('axios');
const fs = require('fs').promises;

class Dota2Bot {
    constructor(discordToken, channelId) {
        this.client = new Client({
            intents: [
                GatewayIntentBits.Guilds,
                GatewayIntentBits.GuildMessages,
                GatewayIntentBits.MessageContent
            ]
        });
        
        this.channelId = channelId;
        this.friends = new Map(); // steamId -> {name, lastMatchId}
        this.checkInterval = 5 * 60 * 1000; // Check every 5 minutes
        this.dataFile = 'friends_data.json';
        
        this.setupEventHandlers();
        this.client.login(discordToken);
    }
    
    setupEventHandlers() {
        this.client.once('ready', async () => {
            console.log(`Bot is ready! Logged in as ${this.client.user.tag}`);
            await this.loadFriendsData();
            this.startMatchTracking();
        });
        
        this.client.on('messageCreate', async (message) => {
            if (message.author.bot) return;
            
            // Bot commands
            if (message.content.startsWith('!dota')) {
                const args = message.content.split(' ');
                const command = args[1];
                
                switch (command) {
                    case 'add':
                        await this.handleAddFriend(message, args[2], args[3]);
                        break;
                    case 'remove':
                        await this.handleRemoveFriend(message, args[2]);
                        break;
                    case 'list':
                        await this.handleListFriends(message);
                        break;
                    case 'check':
                        await this.handleManualCheck(message);
                        break;
                    case 'help':
                        await this.handleHelp(message);
                        break;
                    default:
                        await message.reply('Unknown command. Use `!dota help` for available commands.');
                }
            }
        });
    }
    
    async loadFriendsData() {
        try {
            const data = await fs.readFile(this.dataFile, 'utf8');
            const friendsData = JSON.parse(data);
            this.friends = new Map(Object.entries(friendsData));
            console.log(`Loaded ${this.friends.size} friends from data file`);
        } catch (error) {
            console.log('No existing friends data found, starting fresh');
        }
    }
    
    async saveFriendsData() {
        try {
            const friendsData = Object.fromEntries(this.friends);
            await fs.writeFile(this.dataFile, JSON.stringify(friendsData, null, 2));
        } catch (error) {
            console.error('Error saving friends data:', error);
        }
    }
    
    async handleAddFriend(message, steamId, name) {
        if (!steamId || !name) {
            await message.reply('Usage: `!dota add <steam_id> <name>`');
            return;
        }
        
        // Convert Steam ID to 32-bit if needed
        const accountId = this.steamIdTo32Bit(steamId);
        if (!accountId) {
            await message.reply('Invalid Steam ID format');
            return;
        }
        
        try {
            // Verify the player exists by fetching their profile
            const response = await axios.get(`https://api.opendota.com/api/players/${accountId}`);
            
            this.friends.set(steamId, {
                name: name,
                accountId: accountId,
                lastMatchId: null
            });
            
            await this.saveFriendsData();
            await message.reply(`✅ Added ${name} (${steamId}) to tracking list`);
        } catch (error) {
            await message.reply(`❌ Error adding friend: ${error.message}`);
        }
    }
    
    async handleRemoveFriend(message, steamId) {
        if (!steamId) {
            await message.reply('Usage: `!dota remove <steam_id>`');
            return;
        }
        
        if (this.friends.has(steamId)) {
            const friend = this.friends.get(steamId);
            this.friends.delete(steamId);
            await this.saveFriendsData();
            await message.reply(`✅ Removed ${friend.name} from tracking list`);
        } else {
            await message.reply('❌ Friend not found in tracking list');
        }
    }
    
    async handleListFriends(message) {
        if (this.friends.size === 0) {
            await message.reply('No friends are currently being tracked');
            return;
        }
        
        const friendsList = Array.from(this.friends.entries())
            .map(([steamId, data]) => `• ${data.name} (${steamId})`)
            .join('\n');
            
        const embed = new EmbedBuilder()
            .setTitle('🎮 Tracked Friends')
            .setDescription(friendsList)
            .setColor(0x8B0000);
            
        await message.reply({ embeds: [embed] });
    }
    
    async handleManualCheck(message) {
        await message.reply('🔍 Checking for new matches...');
        await this.checkForNewMatches();
    }
    
    async handleHelp(message) {
        const embed = new EmbedBuilder()
            .setTitle('🤖 Dota 2 Bot Commands')
            .setDescription('Track your friends\' Dota 2 matches!')
            .addFields([
                {
                    name: '!dota add <steam_id> <name>',
                    value: 'Add a friend to track'
                },
                {
                    name: '!dota remove <steam_id>',
                    value: 'Remove a friend from tracking'
                },
                {
                    name: '!dota list',
                    value: 'Show all tracked friends'
                },
                {
                    name: '!dota check',
                    value: 'Manually check for new matches'
                },
                {
                    name: '!dota help',
                    value: 'Show this help message'
                }
            ])
            .setColor(0x8B0000);
            
        await message.reply({ embeds: [embed] });
    }
    
    startMatchTracking() {
        console.log('Started match tracking');
        setInterval(() => {
            this.checkForNewMatches();
        }, this.checkInterval);
        
        // Initial check
        setTimeout(() => {
            this.checkForNewMatches();
        }, 5000);
    }
    
    async checkForNewMatches() {
        for (const [steamId, friendData] of this.friends.entries()) {
            try {
                await this.checkPlayerMatches(steamId, friendData);
                await new Promise(resolve => setTimeout(resolve, 1000)); // Rate limiting
            } catch (error) {
                console.error(`Error checking matches for ${friendData.name}:`, error.message);
            }
        }
    }
    
    async checkPlayerMatches(steamId, friendData) {
        const response = await axios.get(`https://api.opendota.com/api/players/${friendData.accountId}/recentMatches`);
        const matches = response.data;
        
        if (!matches || matches.length === 0) return;
        
        const latestMatch = matches[0];
        
        // Check if this is a new match
        if (!friendData.lastMatchId || latestMatch.match_id > friendData.lastMatchId) {
            // Update last match ID
            friendData.lastMatchId = latestMatch.match_id;
            this.friends.set(steamId, friendData);
            await this.saveFriendsData();
            
            // Send match notification
            await this.sendMatchNotification(friendData, latestMatch);
        }
    }
    
    async sendMatchNotification(friendData, match) {
        const channel = this.client.channels.cache.get(this.channelId);
        if (!channel) return;
        
        try {
            // Get detailed match data and player profile
            const [matchResponse, playerResponse] = await Promise.all([
                axios.get(`https://api.opendota.com/api/matches/${match.match_id}`),
                axios.get(`https://api.opendota.com/api/players/${friendData.accountId}`)
            ]);
            
            const matchDetails = matchResponse.data;
            const playerProfile = playerResponse.data;
            
            // Find player's data in the match
            const playerData = matchDetails.players.find(p => p.account_id === friendData.accountId);
            
            const won = match.radiant_win === (match.player_slot < 128);
            const result = won ? '✅ Victory' : '❌ Defeat';
            const resultColor = won ? 0x00FF00 : 0xFF0000;
            
            const duration = this.formatDuration(match.duration);
            const kda = `${match.kills}/${match.deaths}/${match.assists}`;
            const kdRatio = match.deaths > 0 ? (match.kills / match.deaths).toFixed(2) : match.kills.toFixed(2);
            
            // Additional stats
            const lastHits = playerData ? playerData.last_hits : 'N/A';
            const denies = playerData ? playerData.denies : 'N/A';
            const gpm = playerData ? playerData.gold_per_min : 'N/A';
            const xpm = playerData ? playerData.xp_per_min : 'N/A';
            const heroDamage = playerData ? playerData.hero_damage.toLocaleString() : 'N/A';
            const towerDamage = playerData ? playerData.tower_damage.toLocaleString() : 'N/A';
            const netWorth = playerData ? playerData.net_worth.toLocaleString() : 'N/A';
            
            // Rank information
            const rank = this.getRankInfo(playerProfile);
            const mmrEstimate = playerProfile.mmr_estimate ? 
                `~${playerProfile.mmr_estimate.estimate}` : 'Unranked';
            
            // Build embed
            const embed = new EmbedBuilder()
                .setTitle(`🎮 ${friendData.name} finished a match!`)
                .setColor(resultColor)
                .addFields([
                    {
                        name: 'Result',
                        value: result,
                        inline: true
                    },
                    {
                        name: 'Hero',
                        value: await this.getHeroName(match.hero_id),
                        inline: true
                    },
                    {
                        name: 'KDA',
                        value: `${kda} (${kdRatio} ratio)`,
                        inline: true
                    },
                    {
                        name: 'Duration',
                        value: duration,
                        inline: true
                    },
                    {
                        name: 'Game Mode',
                        value: this.getGameMode(match.game_mode),
                        inline: true
                    },
                    {
                        name: 'Rank/MMR',
                        value: rank || mmrEstimate,
                        inline: true
                    },
                    {
                        name: 'Farm',
                        value: `${lastHits}/${denies} CS`,
                        inline: true
                    },
                    {
                        name: 'GPM/XPM',
                        value: `${gpm}/${xpm}`,
                        inline: true
                    },
                    {
                        name: 'Net Worth',
                        value: `${netWorth} gold`,
                        inline: true
                    },
                    {
                        name: 'Hero Damage',
                        value: heroDamage,
                        inline: true
                    },
                    {
                        name: 'Tower Damage',
                        value: towerDamage,
                        inline: true
                    },
                    {
                        name: 'Match ID',
                        value: `[${match.match_id}](https://www.opendota.com/matches/${match.match_id})`,
                        inline: true
                    }
                ])
                .setTimestamp();
                
            // Add items if available
            if (playerData && playerData.item_0 !== null) {
                const items = [];
                for (let i = 0; i < 6; i++) {
                    const itemId = playerData[`item_${i}`];
                    if (itemId && itemId !== 0) {
                        items.push(await this.getItemName(itemId));
                    }
                }
                if (items.length > 0) {
                    embed.addFields({
                        name: 'Final Items',
                        value: items.join(' • '),
                        inline: false
                    });
                }
            }
                
            await channel.send({ embeds: [embed] });
            
        } catch (error) {
            console.error('Error sending match notification:', error);
            
            // Send basic notification if detailed fetch fails
            const won = match.radiant_win === (match.player_slot < 128);
            const result = won ? '✅ Victory' : '❌ Defeat';
            
            await channel.send(`🎮 ${friendData.name} finished a match! ${result} (${match.kills}/${match.deaths}/${match.assists})`);
        }
    }
    
    steamIdTo32Bit(steamId) {
        // Handle different Steam ID formats
        if (steamId.includes('[U:1:')) {
            // Steam ID3 format: [U:1:123456789]
            const match = steamId.match(/\[U:1:(\d+)\]/);
            return match ? parseInt(match[1]) : null;
        } else if (steamId.startsWith('STEAM_')) {
            // Steam ID format: STEAM_0:Y:Z
            const match = steamId.match(/STEAM_[01]:([01]):(\d+)/);
            if (match) {
                return parseInt(match[2]) * 2 + parseInt(match[1]);
            }
        } else if (steamId.length >= 10 && !isNaN(steamId)) {
            // Assume it's already a 32-bit account ID or 64-bit Steam ID
            const id = BigInt(steamId);
            if (id > 76561197960265728n) {
                // 64-bit Steam ID, convert to 32-bit
                return Number(id - 76561197960265728n);
            } else {
                // Assume it's already 32-bit
                return parseInt(steamId);
            }
        }
        return null;
    }
    
    getRankInfo(playerProfile) {
        const rankTier = playerProfile.rank_tier;
        if (!rankTier) return null;
        
        const ranks = {
            10: 'Herald [1]', 11: 'Herald [2]', 12: 'Herald [3]', 13: 'Herald [4]', 14: 'Herald [5]',
            20: 'Guardian [1]', 21: 'Guardian [2]', 22: 'Guardian [3]', 23: 'Guardian [4]', 24: 'Guardian [5]',
            30: 'Crusader [1]', 31: 'Crusader [2]', 32: 'Crusader [3]', 33: 'Crusader [4]', 34: 'Crusader [5]',
            40: 'Archon [1]', 41: 'Archon [2]', 42: 'Archon [3]', 43: 'Archon [4]', 44: 'Archon [5]',
            50: 'Legend [1]', 51: 'Legend [2]', 52: 'Legend [3]', 53: 'Legend [4]', 54: 'Legend [5]',
            60: 'Ancient [1]', 61: 'Ancient [2]', 62: 'Ancient [3]', 63: 'Ancient [4]', 64: 'Ancient [5]',
            70: 'Divine [1]', 71: 'Divine [2]', 72: 'Divine [3]', 73: 'Divine [4]', 74: 'Divine [5]',
            80: 'Immortal'
        };
        
        return ranks[rankTier] || `Rank ${rankTier}`;
    }
    
    async getHeroName(heroId) {
        // Fetch hero data from OpenDota API
        try {
            if (!this.heroes) {
                const response = await axios.get('https://api.opendota.com/api/heroes');
                this.heroes = {};
                response.data.forEach(hero => {
                    this.heroes[hero.id] = hero.localized_name;
                });
            }
            return this.heroes[heroId] || `Hero ${heroId}`;
        } catch (error) {
            return `Hero ${heroId}`;
        }
    }
    
    async getItemName(itemId) {
        // Fetch item data from OpenDota API
        try {
            if (!this.items) {
                const response = await axios.get('https://api.opendota.com/api/constants/items');
                this.items = {};
                Object.entries(response.data).forEach(([key, item]) => {
                    this.items[item.id] = item.dname || key;
                });
            }
            return this.items[itemId] || `Item ${itemId}`;
        } catch (error) {
            return `Item ${itemId}`;
        }
    }
    
    getGameMode(modeId) {
        const modes = {
            0: 'Unknown', 1: 'All Pick', 2: 'Captain\'s Mode', 3: 'Random Draft',
            4: 'Single Draft', 5: 'All Random', 22: 'Ranked All Pick'
        };
        return modes[modeId] || `Mode ${modeId}`;
    }
    
    formatDuration(seconds) {
        const minutes = Math.floor(seconds / 60);
        const remainingSeconds = seconds % 60;
        return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
    }
}

// Usage - Get from environment variables for Railway
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const CHANNEL_ID = process.env.DISCORD_CHANNEL_ID;

if (!BOT_TOKEN || !CHANNEL_ID) {
    console.error('Missing required environment variables: DISCORD_BOT_TOKEN or DISCORD_CHANNEL_ID');
    process.exit(1);
}

const bot = new Dota2Bot(BOT_TOKEN, CHANNEL_ID);

module.exports = Dota2Bot;