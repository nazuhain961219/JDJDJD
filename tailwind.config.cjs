module.exports = { content: ["./public/index.html", "./public/js/*.js"], ...{
            darkMode: 'class',
            theme: {
                extend: {
                    colors: {
                        ptptnBlue: '#2F2F82',
                        ptptnYellow: '#FDE900',
                        darkNavy: '#0B1026',
                        electricBlue: '#00D4FF',
                        neonPurple: '#8B5CF6',
                        emeraldGreen: '#10B981',
                        coralOrange: '#FF7849',
                    },
                    fontFamily: {
                        display: ['Orbitron', 'sans-serif'],
                        sans: ['Inter', 'sans-serif'],
                    }
                }
            }
        } };
